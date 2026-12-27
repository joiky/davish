package assistant

import (
	"context"
	"encoding/json"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestDirectDiagnosticTarget(t *testing.T) {
	for input, tool := range map[string]string{
		"local run hostname": "run_local", "本机执行 hostname": "run_local", "请在本地运行命令：whoami": "run_local",
		"执行 pwd": "run_terminal", "当前终端执行 df -h": "run_terminal", "run pwd": "run_terminal", "远程运行 uptime": "run_terminal",
		"不要执行 pwd": "", "本机执行 pwd; date": "", "local run /bin/sh": "", "local run whoami\nrun hostname": "", "run ls *": "", "请解释 run pwd": "", "run pwd > output": "",
	} {
		got, _ := directDiagnostic(input)
		if got != tool {
			t.Errorf("target for %q = %q", input, got)
		}
	}
}

func TestLocalRequiresReviewAndNeverSendsDirectResult(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("pwd is POSIX")
	}
	home := t.TempDir()
	resolved, err := filepath.EvalSymlinks(home)
	if err != nil {
		t.Fatal(err)
	}
	for _, allow := range []bool{true, false} {
		events := make(chan Event, 12)
		recorder := &testTerminal{}
		m := New(Config{Home: home, Terminal: recorder, CheckTarget: func(string) error { return nil }, Emit: func(e Event) { events <- e }})
		s := &session{id: "s", serverID: "srv", lifetime: t.Context(), questions: make(chan string, 1)}
		m.sessions[s.id] = s
		if err := m.Send("s", "本机执行 pwd"); err != nil {
			t.Fatal(err)
		}
		var requested, result bool
	loop:
		for {
			select {
			case e := <-events:
				switch e.Kind {
				case KindRequest:
					if !e.Direct || e.Tool != "run_local" || e.Session != "s" || result {
						t.Fatal("wrong review")
					}
					requested = true
					if allow {
						m.Respond(e.ID, "approved")
					} else {
						m.Respond(e.ID, "")
					}
				case KindToolResult:
					if !requested || e.Failed == allow || (allow && e.Text != resolved && e.Text != home) || (!allow && e.Text != "") {
						t.Fatal("wrong local result")
					}
					result = true
				case KindDone:
					break loop
				}
			case <-time.After(5 * time.Second):
				t.Fatal("no direct answer")
			}
		}
		if recorder.calls != 0 || !result || len(s.questions) != 0 {
			t.Fatal("local command leaked to the remote session or provider")
		}
	}
}

func TestLocalRestriction(t *testing.T) {
	m := New(Config{CheckTarget: func(string) error { return nil }, Emit: func(Event) { t.Fatal("invalid request sent for approval") }})
	m.sessions["s"] = &session{serverID: "one", lifetime: t.Context()}
	for _, line := range []string{"sudo pwd", "whoami && ls", "whoami\r", "cat file", "sh", "ls /", "date -s today", "hostname example"} {
		b, _ := json.Marshal(actionInput{Command: line})
		if _, err := m.localTool("s", "one").Call(t.Context(), b); err == nil {
			t.Error("unsupported command accepted")
		}
	}
	var out localOutput
	_, _ = out.Write([]byte(strings.Repeat("x", maxResultText*2)))
	_, _ = out.Write([]byte("more"))
	if len(out.data) != maxResultText+1 {
		t.Fatal("local output not bounded")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := runLocal(ctx, t.TempDir(), "hostname"); err == nil {
		t.Fatal("ran on a cancelled turn")
	}
}
