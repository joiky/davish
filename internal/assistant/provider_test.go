package assistant

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"
	"testing"

	"davish/internal/mcp"
)

func fakeCodex() int {
	switch os.Args[1] {
	case "--version":
		fmt.Println("codex-cli 1")
	case "login":
		if strings.Join(os.Args[1:], " ") != "login status" {
			return 1
		}
	case "exec":
		if os.Args[2] == "--help" {
			fmt.Println("--disable --ignore-user-config --ephemeral --sandbox --json --no-subagents --no-read-memories --web-search")
			return 0
		}
		for _, required := range []string{"--ignore-user-config", "--ephemeral", "read-only", "shell_tool", "unified_exec", "hooks", "--no-subagents", "--no-read-memories", "--json", "-"} {
			if !slices.Contains(os.Args, required) {
				return 2
			}
		}
		if strings.Contains(strings.Join(os.Args, " "), "question") {
			return 3
		}
		prompt, _ := io.ReadAll(os.Stdin)
		if !strings.Contains(string(prompt), "question") {
			return 4
		}
		answer := `{"read":"disk_usage","args":{"server":"another"}}`
		if strings.Contains(string(prompt), "sample result") {
			answer = "Answer"
		}
		b, _ := json.Marshal(map[string]any{"type": "item.completed", "item": map[string]string{"type": "agent_message", "text": answer}})
		fmt.Println(string(b))
		fmt.Println(`{"type":"turn.completed"}`)
	default:
		return 5
	}
	return 0
}

func TestCodexConversation(t *testing.T) {
	f := newFixture(t, Codex)
	f.m.cfg.LookPath = func(name string) (string, error) {
		if name != Codex {
			t.Fatal(name)
		}
		return f.exe, nil
	}
	f.m.cfg.Tools = func(server string) []mcp.Tool {
		return []mcp.Tool{{Name: "disk_usage", Call: func(_ context.Context, args json.RawMessage) (string, error) {
			if server != "one" || string(args) != `{"server":"one"}` {
				t.Errorf("wrong server: %s %s", server, args)
			}
			return "sample result", nil
		}}}
	}
	id, err := f.m.Open(t.Context(), Codex, "one", "", ModelSettings{})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.m.Send(id, "question"); err != nil {
		t.Fatal(err)
	}
	f.r.next(t, KindTool)
	f.r.next(t, KindToolResult)
	if e := f.r.next(t, KindText); e.Text != "Answer" {
		t.Fatalf("%+v", e)
	}
	f.r.next(t, KindDone)
	f.m.Stop(id)
	f.r.next(t, KindExit)
	if err := f.m.Send(id, "again"); err == nil {
		t.Fatal("stopped session accepted a question")
	}
}

func TestProviderBoundaries(t *testing.T) {
	m := New(Config{LookPath: func(string) (string, error) { t.Fatal("unexpected lookup"); return "", nil }})
	if m.Probe(t.Context(), "other", "").Problem != "unsupported" {
		t.Fatal("unknown provider")
	}
	for _, line := range []string{`{"type":"turn.failed","message":"diagnostic"}`, `{"type":"item.completed","item":{"type":"reasoning","text":"ignored"}}`, "bad input"} {
		if s, err := codexAnswer(strings.NewReader(line)); err == nil || s != "" {
			t.Fatalf("%q %v", s, err)
		}
	}
	if result, called := readTool(t.Context(), nil, "one", `{"read":"shell"}`, func(Event) { t.Fatal("unknown tool ran") }); !called || result == "" {
		t.Fatal("unknown tool accepted")
	}
}

// Opt in on a developer machine to check CLI discovery, flags and local
// login status. No prompt, provider API call or SSH connection is needed.
func TestInstalledProviderProbe(t *testing.T) {
	if os.Getenv("DAVISH_TEST_CLI") != "1" {
		t.Skip("local CLI smoke test")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		t.Fatal(err)
	}
	m := New(Config{Home: home})
	for _, provider := range []string{Codex, Claude, Agy} {
		info := m.Probe(t.Context(), provider, "")
		if info.Problem != "" && info.Problem != "signedOut" {
			t.Errorf("%s: %s", provider, info.Problem)
		}
		if info.Login == "" || info.Version == "" {
			t.Errorf("%s: missing login command or version", provider)
		}
	}
}
