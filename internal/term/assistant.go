package term

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"

	"davish/internal/shellx"
)

// Only these fixed diagnostic commands can run automatically after the
// user reviews the target and accepts the command. No shell fragments,
// substitutions, redirects or extra flags from an agent enter the PTY.
var diagnostics = []string{
	"pwd", "whoami", "id", "hostname", "hostname -f", "uname -a", "uptime", "date", "ls", "ls -la", "ls -lh", "ls -lah",
	"df -h", "df -Th", "df -i", "free -h", "nproc", "lsblk", "sw_vers", "docker ps", "docker ps -a", "docker images",
	"systemctl --failed --no-pager", "journalctl --disk-usage",
}

// Diagnostics lists the commands offered to an assistant.
func Diagnostics() []string { return append([]string(nil), diagnostics...) }

// DiagnosticLine returns the canonical command or an empty string.
func DiagnosticLine(command string) string {
	for _, line := range diagnostics {
		if line == command {
			return line
		}
	}
	return ""
}

const captureLimit = 8192

var errCapture = errors.New("terminal did not finish the diagnostic")

type diagnostic struct {
	begin, end []byte
	started    bool
	buf        []byte
	result     chan outcome
}
type outcome struct {
	text string
	exit int
}

// A nonce keeps an old prompt or another command's output out of the
// answer. No scrollback, user input or later terminal output is read.
func newDiagnostic(command string) (*diagnostic, string, error) {
	if DiagnosticLine(command) == "" {
		return nil, "", errors.New("unsupported diagnostic")
	}
	nonce, err := newID()
	if err != nil {
		return nil, "", err
	}
	d := &diagnostic{begin: []byte("\x1b]976;" + nonce + ";start\a"), end: []byte("\x1b]976;" + nonce + ";exit;"), result: make(chan outcome, 1)}
	script := `printf '\033]976;%s;start\007' "$1"; shift; "$@"; printf '\033]976;%s;exit;%s\007' "$0" "$?"`
	args := []string{"-c", script, nonce, nonce}
	args = append(args, strings.Fields(command)...)
	return d, shellx.Cmd("sh", args...).String(), nil
}

// Called by the session's single reader. A full capture fails closed.
func (d *diagnostic) feed(b []byte) {
	if d.buf == nil && d.started {
		return
	}
	d.buf = append(d.buf, b...)
	if !d.started {
		i := bytes.Index(d.buf, d.begin)
		if i < 0 {
			if len(d.buf) > len(d.begin) {
				d.buf = d.buf[len(d.buf)-len(d.begin):]
			}
			return
		}
		d.started = true
		d.buf = d.buf[i+len(d.begin):]
	}
	if i := bytes.Index(d.buf, d.end); i >= 0 && i <= captureLimit {
		tail := d.buf[i+len(d.end):]
		if j := bytes.IndexByte(tail, '\a'); j >= 0 {
			code, err := strconv.Atoi(string(tail[:j]))
			if err != nil || code < 0 || code > 255 {
				code = -1
			}
			d.result <- outcome{strings.TrimSpace(string(d.buf[:i])), code}
			d.buf = nil
			return
		}
	}
	if len(d.buf) > captureLimit+len(d.end)+4 {
		d.result <- outcome{exit: -1}
		d.buf = nil
	}
}

// RunDiagnostic claims one live remote PTY. User writes are refused until
// the marked answer, cancellation, hangup or timeout releases that PTY.
func (s *Service) RunDiagnostic(ctx context.Context, serverID, id, command string) (string, int, error) {
	sess, err := s.get(id)
	if err != nil || serverID == "" || sess.serverID != serverID || !sess.interactive {
		return "", -1, errors.New("terminal target changed")
	}
	d, line, err := newDiagnostic(command)
	if err != nil {
		return "", -1, err
	}
	sess.writeMu.Lock()
	if ctx.Err() != nil || sess.partial || !sess.capture.CompareAndSwap(nil, d) {
		sess.writeMu.Unlock()
		return "", -1, errors.New("terminal is busy")
	}
	defer sess.capture.CompareAndSwap(d, nil)
	_, err = io.WriteString(sess.stdin, line+"\r")
	sess.writeMu.Unlock()
	if err != nil {
		return "", -1, errCapture
	}
	select {
	case out := <-d.result:
		if out.exit < 0 {
			return "", -1, errCapture
		}
		return out.text, out.exit, nil
	case <-time.After(30 * time.Second):
		return "", -1, errCapture
	case <-ctx.Done():
		return "", -1, fmt.Errorf("diagnostic: %w", ctx.Err())
	}
}
