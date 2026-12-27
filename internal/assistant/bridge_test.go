package assistant

import (
	"bufio"
	"bytes"
	"encoding/json"
	"log/slog"
	"os"
	"strings"
	"testing"

	"davish/internal/mcp"
	"davish/internal/term"
)

const mockSocket = "DAVISH_FAKE_SOCKET"

// A real local PTY and authenticated MCP socket, but no API requests or SSH.
func interactiveBridge() int {
	if !bufio.NewScanner(os.Stdin).Scan() {
		return 1
	}
	req := `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_servers","arguments":{}}}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"open_terminal","arguments":{}}}
`
	var out bytes.Buffer
	if mcp.Bridge(os.Getenv(mockSocket), strings.NewReader(req), &out) != 0 {
		return 2
	}
	if !strings.Contains(out.String(), "web-visible") || strings.Contains(out.String(), "db-hidden") || !strings.Contains(out.String(), "opened and linked") {
		return 3
	}
	return 0
}

type discardTerminalEvents struct{}

func (discardTerminalEvents) Emit(string, any) {}

func TestNativeBridgePTY(t *testing.T) {
	f := newFixture(t, "interactive")
	dir, err := os.MkdirTemp("", "dvlink")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = os.Remove(dir) }()
	log := slog.New(slog.DiscardHandler)
	ctrl := mcp.NewController(mcp.Env{ConfigDir: t.TempDir(), SocketDir: dir, Log: log, Locked: func() error { return nil }, Servers: func() []mcp.ServerRef {
		return []mcp.ServerRef{{ID: "one", Name: "web-visible", State: "connected"}, {ID: "two", Name: "db-hidden", State: "connected"}}
	}}, mcp.Deps{AppVersion: "test"})
	defer ctrl.Close()
	programs := term.New(nil, discardTerminalEvents{}, log)
	defer programs.CloseAll()
	defer f.m.StopAll()
	f.m.cfg.Grant = ctrl
	f.m.cfg.CheckTarget = ctrl.CheckTarget
	f.m.cfg.Terminal = programs
	f.m.cfg.Programs = programs
	f.m.cfg.LookPath = func(string) (string, error) { return f.exe, nil }
	t.Setenv(mockSocket, dir)
	n, err := f.m.StartNative(t.Context(), Agy, "one", "", 80, 24, ModelSettings{})
	if err != nil {
		t.Fatal(err)
	}
	if err := programs.Write(n.PTY, "go\r"); err != nil {
		t.Fatal(err)
	}
	if e := f.r.next(t, KindLinked); e.Session != n.Session {
		t.Fatal("wrong authenticated bridge")
	}
	e := f.r.next(t, KindRequest)
	if e.Tool != "open_terminal" || e.Session != n.Session {
		t.Fatal("wrong action")
	}
	f.m.Respond(e.ID, "opened")
	f.r.next(t, KindUnlinked)
	if e := f.r.next(t, KindExit); e.Failed {
		t.Fatal("private MCP bridge did not finish")
	}
}

func TestAssistantToolAnnotations(t *testing.T) {
	m := New(Config{Terminal: &testTerminal{}, CheckTarget: func(string) error { return nil }})
	srv := mcp.NewServer(mcp.Deps{})
	srv.Tools = append(srv.Tools, m.actionTools("session", "one")...)
	var out bytes.Buffer
	req := `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`
	if err := srv.Serve(t.Context(), strings.NewReader(req), &out); err != nil {
		t.Fatal(err)
	}
	var reply struct {
		Result struct {
			Tools []struct {
				Name        string
				Annotations struct {
					ReadOnlyHint    bool
					DestructiveHint bool
				}
			}
		}
	}
	if err := json.Unmarshal(out.Bytes(), &reply); err != nil {
		t.Fatal(err)
	}
	actions := map[string]bool{"open_terminal": true, "run_terminal": true, "run_local": true, "open_app": true, "app_action": true}
	for _, tool := range reply.Result.Tools {
		if tool.Annotations.ReadOnlyHint == actions[tool.Name] || tool.Annotations.DestructiveHint != (tool.Name == "app_action") {
			t.Errorf("misleading MCP hints for %s", tool.Name)
		}
		delete(actions, tool.Name)
	}
	if len(actions) != 0 {
		t.Fatal("missing private tools")
	}
}
