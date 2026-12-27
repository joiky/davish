package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"davish/internal/events"
	"davish/internal/lock"
)

type fakeProgram struct {
	dir   string
	args  []string
	grant bool
	fail  bool
	exit  chan int
	once  sync.Once
}

func (p *fakeProgram) StartProgram(_, _ int, _ string, args, env []string, dir string) (string, <-chan int, error) {
	p.dir, p.args = dir, args
	for _, v := range env {
		if strings.HasPrefix(v, tokenEnv+"=tok-") {
			p.grant = true
		}
	}
	if p.fail {
		return "", nil, errors.New("failed")
	}
	p.exit = make(chan int, 1)
	return "local-terminal", p.exit, nil
}
func (p *fakeProgram) Close(string) error {
	p.once.Do(func() { p.exit <- 0 })
	return nil
}

func TestNativeCLI(t *testing.T) {
	for _, provider := range []string{Codex, Claude, Agy} {
		t.Run(provider, func(t *testing.T) {
			f := newFixture(t, provider)
			p := &fakeProgram{}
			f.m.cfg.Programs = p
			f.m.cfg.CheckTarget = func(server string) error {
				if server != "one" {
					return errDenied
				}
				return nil
			}
			f.m.cfg.LookPath = func(string) (string, error) { return f.exe, nil }
			n, err := f.m.StartNative(t.Context(), provider, "one", "", 80, 24, ModelSettings{})
			if err != nil {
				t.Fatal(err)
			}
			if n.PTY != "local-terminal" || !p.grant || !slices.Equal(f.g.granted, []string{"one"}) {
				t.Fatal("bad local grant")
			}
			if err := f.m.Send(n.Session, "no"); err == nil {
				t.Fatal("managed input reached an interactive CLI")
			}
			line := strings.Join(p.args, " ")
			for _, s := range []string{"tok-", "--dangerously", "dontAsk", "--yolo", "--full-auto", "--print"} {
				if strings.Contains(line, s) {
					t.Error("invalid interactive switches")
				}
			}
			if provider == Codex {
				if !strings.Contains(line, "mcp-granted") || !strings.Contains(line, tokenEnv) || !strings.Contains(line, nativeName) {
					t.Fatal("missing bridge")
				}
			} else {
				config := filepath.Join(p.dir, "davish.mcp.json")
				if provider == Agy {
					config = filepath.Join(p.dir, ".agents", "mcp_config.json")
				}
				b, err := os.ReadFile(config) //nolint:gosec // controlled test workspace
				if err != nil || !json.Valid(b) || !strings.Contains(string(b), nativeName) || !strings.Contains(string(b), "mcp-granted") || strings.Contains(string(b), "tok-") {
					t.Fatal("bad scoped MCP config")
				}
			}
			switch provider {
			case Codex:
				f.m.Observe(events.LockState, lock.State{Locked: true})
			case Agy:
				_ = p.Close(n.PTY)
			default:
				f.m.Stop(n.Session)
			}
			f.r.next(t, KindExit)
			if f.g.revoked != 1 {
				t.Fatal("grant still alive")
			}
			if _, err := os.Stat(p.dir); !os.IsNotExist(err) {
				t.Fatal("configuration not cleaned up")
			}
		})
	}
}

func TestNativeFailureRevokesGrant(t *testing.T) {
	f := newFixture(t, Agy)
	p := &fakeProgram{fail: true}
	f.m.cfg.Programs = p
	f.m.cfg.CheckTarget = func(string) error { return nil }
	f.m.cfg.LookPath = func(string) (string, error) { return f.exe, nil }
	if _, err := f.m.StartNative(t.Context(), Agy, "one", "", 80, 24, ModelSettings{}); err == nil || f.g.revoked != 1 {
		t.Fatal("failed launch leaked a grant")
	}
	if _, err := os.Stat(p.dir); !os.IsNotExist(err) {
		t.Fatal("failed launch kept workspace")
	}
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	cancel()
	if _, err := f.m.StartNative(ctx, Agy, "one", "", 80, 24, ModelSettings{}); err == nil || len(f.g.granted) != 1 {
		t.Fatal("cancelled launch received a grant")
	}
}

func TestNativeCleanupKeepsNewFiles(t *testing.T) {
	f := newFixture(t, Agy)
	p := &fakeProgram{}
	f.m.cfg.Programs = p
	f.m.cfg.CheckTarget = func(string) error { return nil }
	f.m.cfg.LookPath = func(string) (string, error) { return f.exe, nil }
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	if _, err := f.m.StartNative(ctx, Agy, "one", "", 80, 24, ModelSettings{}); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = os.Remove(p.dir) }()
	config := filepath.Join(p.dir, ".agents", "mcp_config.json")
	defer func() { _ = os.Remove(filepath.Dir(config)) }()
	defer func() { _ = os.Remove(config) }()
	saved := filepath.Join(p.dir, "saved.json")
	defer func() { _ = os.Remove(saved) }()
	if err := os.Rename(config, saved); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(config, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	cancel()
	f.r.next(t, KindExit)
	if f.g.revoked != 1 {
		t.Fatal("grant not revoked on cancellation")
	}
	for _, path := range []string{config, saved} {
		if _, err := os.Stat(path); err != nil {
			t.Fatal("user file removed", err)
		}
	}
}
