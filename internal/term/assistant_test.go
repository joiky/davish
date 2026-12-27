package term

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"os/exec"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestDiagnosticEnvelope(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX shell")
	}
	d, line, err := newDiagnostic("pwd")
	if err != nil {
		t.Fatal(err)
	}
	out, err := exec.CommandContext(t.Context(), "sh", "-c", line).Output() //nolint:gosec // generated from a fixed command
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range append(append([]byte("prompt"), out...), []byte("later input")...) {
		d.feed([]byte{b})
	}
	select {
	case got := <-d.result:
		if !strings.HasSuffix(got.text, "/term") || got.exit != 0 || strings.Contains(got.text, "prompt") {
			t.Fatal("capture included unrelated output")
		}
	default:
		t.Fatal("split markers lost")
	}
	for _, cmd := range []string{"pwd; date", "pwd\n", "ls *", "ls -la > output", "whoami\x1b", "rm -f test"} {
		if _, _, err := newDiagnostic(cmd); err == nil {
			t.Fatalf("allowed %q", cmd)
		}
	}
}

type captureWriter struct{ bytes.Buffer }

func (*captureWriter) Close() error { return nil }
func TestDiagnosticSessionScope(t *testing.T) {
	s := New(nil, nil, slog.New(slog.DiscardHandler))
	w := &captureWriter{}
	sess := &session{serverID: "one", interactive: true, stdin: w}
	s.sessions["a"] = sess
	for _, target := range []string{"two", ""} {
		if _, _, err := s.RunDiagnostic(t.Context(), target, "a", "pwd"); err == nil {
			t.Fatal("wrong server")
		}
	}
	sess.partial = true
	if _, _, err := s.RunDiagnostic(t.Context(), "one", "a", "pwd"); err == nil || w.Len() != 0 {
		t.Fatal("wrote to partial input")
	}
	sess.partial = false
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	read, write := io.Pipe()
	sess.stdin = write
	done := make(chan struct{})
	go func() { defer close(done); _, _, _ = s.RunDiagnostic(ctx, "one", "a", "pwd") }()
	if _, err := read.Read(make([]byte, 1024)); err != nil {
		t.Fatal(err)
	}
	if err := s.Write("a", "x"); err == nil {
		t.Fatal("mixed manual input")
	}
	cancel()
	<-done
	sess.stdin = w
	if err := s.Write("a", "x"); err != nil {
		t.Fatal(err)
	}
}

// Exercise the same PTY framing without a network or a real SSH server.
func TestDiagnosticInPTY(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX shell")
	}
	rec := newRecorder()
	svc := newLocalService(rec)
	t.Cleanup(svc.CloseAll)
	id, err := svc.openLocal(88, 24, "/bin/sh", []string{"-i"}, []string{"PATH=/bin:/usr/bin", "PS1=mock-prompt "})
	if err != nil {
		t.Fatal(err)
	}
	rec.waitFor(t, "mock-prompt")
	if _, _, err = svc.RunDiagnostic(t.Context(), "test", id, "pwd"); err == nil {
		t.Fatal("local session accepted")
	}
	sess, err := svc.get(id)
	if err != nil {
		t.Fatal(err)
	}
	sess.serverID = "test"
	sess.interactive = true
	if err := svc.Write(id, "cd /tmp && echo ready-$((3+4))\r"); err != nil {
		t.Fatal(err)
	}
	rec.waitFor(t, "ready-7")
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	output, code, err := svc.RunDiagnostic(ctx, "test", id, "pwd")
	if err != nil || code != 0 || output != "/tmp" {
		t.Fatalf("status %d, error %v, correct output %v", code, err, output == "/tmp")
	}
	if err := svc.Write(id, "echo taken-$((8+1))\r"); err != nil {
		t.Fatal(err)
	}
	rec.waitFor(t, "taken-9")
}
