package assistant

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"davish/internal/fakessh"
	"davish/internal/platform"
	"davish/internal/term"
)

type testSSH struct{ client *ssh.Client }

func (s testSSH) Client(id string) (*ssh.Client, error) {
	if id != "one" {
		return nil, errors.New("unknown test server")
	}
	return s.client, nil
}

func (testSSH) WaitPlatform(context.Context, string) platform.OS { return platform.Linux }

// Drive two real SSH channels on a loopback fixture through the chat and
// terminal services. The fixture only replies with markers and canned data.
// It never executes input from the socket.
func TestDirectDiagnosticOverSSH(t *testing.T) {
	var opened, writes atomic.Int32
	server := fakessh.Start(t, func(ch ssh.Channel, req *ssh.Request) {
		if req.Type != "shell" {
			if req.WantReply {
				_ = req.Reply(req.Type == "pty-req", nil)
			}
			return
		}
		tab := opened.Add(1)
		_ = req.Reply(true, nil)
		r := bufio.NewReader(ch)
		for {
			line, err := r.ReadString('\r')
			if err != nil {
				return
			}
			writes.Add(1)
			fields := strings.Fields(line)
			n := len(fields)
			if n < 5 || fields[n-1] != "pwd" || fields[n-2] != fields[n-3] || len(fields[n-2]) != 16 {
				_ = ch.Close()
				return
			}
			tag := fields[n-2]
			_, _ = fmt.Fprintf(ch, "old scrollback\r\n\x1b]976;%s;start\a/tab%d\r\n\x1b]976;%s;exit;0\ashell prompt", tag, tab, tag)
		}
	})
	log := slog.New(slog.DiscardHandler)
	svc := term.New(testSSH{server.Dial(t)}, discardTerminalEvents{}, log)
	t.Cleanup(svc.CloseAll)
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	tabs := make([]string, 2)
	for i := range tabs {
		id, err := svc.Start(ctx, "one", 80, 24, false, "")
		if err != nil {
			t.Fatal(err)
		}
		tabs[i] = id
	}
	events := &recorder{ch: make(chan Event, 32)}
	audit := &testTerminal{}
	m := New(Config{Terminal: svc, Audit: audit, CheckTarget: func(string) error { return nil }, Emit: events.emit})
	s := &session{id: "chat", serverID: "one", questions: make(chan string, 1), lifetime: ctx}
	m.sessions[s.id] = s
	for i, reply := range []string{"", tabs[1], tabs[0]} {
		if err := m.Send(s.id, "执行 pwd"); err != nil {
			t.Fatal(err)
		}
		e := events.next(t, KindRequest)
		if !e.Direct || e.Tool != "run_terminal" || e.Session != s.id {
			t.Fatal("missing direct review")
		}
		m.Respond(e.ID, reply)
		res := events.next(t, KindToolResult)
		done := events.next(t, KindDone)
		if done.Failed != (reply == "") || res.Failed != done.Failed || len(s.questions) != 0 {
			t.Fatal("unexpected status or message sent to a provider")
		}
		if int(writes.Load()) != i || opened.Load() != 2 {
			t.Fatal("unapproved write or unexpected SSH session")
		}
		if i == 0 {
			if res.Text != "" || audit.entry.Command != "" {
				t.Fatal("declined action returned output or ran")
			}
			continue
		}
		want := fmt.Sprintf("exit 0\n/tab%d", 3-i)
		if res.Text != want || audit.entry.ServerID != "one" || audit.entry.Command != "pwd" || audit.entry.Exit != 0 {
			t.Fatal("wrong shell, unrelated output or missing audit entry")
		}
	}
}
