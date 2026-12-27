package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"davish/internal/audit"
)

type testTerminal struct {
	calls             int
	server, tab, line string
	entry             audit.Entry
}

func (t *testTerminal) RunDiagnostic(_ context.Context, server, tab, line string) (string, int, error) {
	t.calls++
	t.server, t.tab, t.line = server, tab, line
	return "private-output", 0, nil
}
func (t *testTerminal) Add(e audit.Entry) audit.Entry { t.entry = e; return e }

func TestAssistantActions(t *testing.T) {
	for _, mode := range []string{"allow", "deny", "stale", "locked", "close", "injected", "other", "open", "cancel"} {
		t.Run(mode, func(t *testing.T) {
			terminal := &testTerminal{}
			life, stop := context.WithCancel(t.Context())
			defer stop()
			ctx, cancel := context.WithTimeout(t.Context(), time.Second)
			defer cancel()
			locked := false
			requests, resolved := 0, 0
			var m *Manager
			m = New(Config{Terminal: terminal, Audit: terminal, CheckTarget: func(server string) error {
				if locked || server != "srv" {
					return errors.New("unavailable")
				}
				return nil
			}, Emit: func(e Event) {
				if e.Kind == KindResolved {
					resolved++
					return
				}
				if e.Kind != KindRequest || e.Session != "agent" || e.ID == "" {
					t.Fatal("bad request")
				}
				requests++
				switch mode {
				case "deny":
					m.Respond(e.ID, "")
				case "locked":
					locked = true
				case "close":
					stop()
				case "cancel":
					cancel()
					return
				}
				m.Respond(e.ID, "pty")
				m.Respond(e.ID, "different")
			}})
			m.sessions["agent"] = &session{id: "agent", lifetime: life, serverID: "srv"}
			tools := m.actionTools("agent", "srv")
			args := json.RawMessage(`{"command":"pwd"}`)
			index := 1
			switch mode {
			case "other":
				args = json.RawMessage(`{"server":"another","command":"pwd"}`)
			case "injected":
				args = json.RawMessage(`{"command":"pwd; date"}`)
			case "stale":
				delete(m.sessions, "agent")
			case "open":
				args = nil
				index = 0
			}
			got, err := tools[index].Call(ctx, args)
			if len(m.pending) > 0 || requests != resolved {
				t.Fatal("request leaked")
			}
			switch mode {
			case "allow":
				if err != nil || got != "exit 0\nprivate-output" || terminal.calls != 1 || terminal.server != "srv" || terminal.tab != "pty" || terminal.line != "pwd" || terminal.entry.Command != "pwd" || terminal.entry.ServerID != "srv" || terminal.entry.App != "assistant" {
					t.Fatal("approved action did not reach its target")
				}
			case "open":
				if err != nil || got == "" || requests != 1 || terminal.calls > 0 {
					t.Fatal("opening a terminal should never write input")
				}
			default:
				if err == nil || got != "" || terminal.calls > 0 {
					t.Fatal("unapproved action or output")
				}
			}
		})
	}
}
