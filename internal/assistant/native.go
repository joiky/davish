package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"

	"davish/internal/profile"
)

// Programs runs an interactive CLI directly in the local terminal service.
// Neither the user nor the model can supply a command line here.
type Programs interface {
	StartProgram(cols, rows int, name string, args, env []string, dir string) (string, <-chan int, error)
	Close(id string) error
}

// Native identifies the Davish conversation and its separate local PTY.
type Native struct {
	Session string `json:"session"`
	PTY     string `json:"pty"`
}

const nativeName = "davish_link"

func nativeArgs(provider, self, dir string) ([]string, string, error) {
	switch provider {
	case Codex:
		command, err := json.Marshal(self)
		if err != nil {
			return nil, "", errDenied
		}
		vars := []string{tokenEnv}
		if profile.Name() != "" {
			vars = append(vars, profile.Env)
		}
		forwarded, _ := json.Marshal(vars)
		const key = "mcp_servers." + nativeName + "."
		return []string{"-c", key + "command=" + string(command), "-c", key + `args=["mcp-granted"]`, "-c", key + "env_vars=" + string(forwarded), "-c", key + "tool_timeout_sec=135"}, "", nil
	case Claude:
		config := filepath.Join(dir, "davish.mcp.json")
		return []string{"--strict-mcp-config", "--mcp-config", config}, config, writeConfig(config, self, nativeName, true)
	case Agy:
		folder := filepath.Join(dir, ".agents")
		config := filepath.Join(folder, "mcp_config.json")
		if err := os.Mkdir(folder, 0o700); err != nil {
			return nil, "", err
		}
		return []string{"--no-server"}, config, writeConfig(config, self, nativeName, false)
	default:
		return nil, "", errDenied
	}
}

// StartNative opens the provider's own interactive experience and keeps
// its normal permission prompts. Only the private Davish bridge is scoped
// by Davish. A provider's own tools have their own permissions.
func (m *Manager) StartNative(ctx context.Context, provider, serverID, override string, cols, rows int, model ModelSettings) (Native, error) {
	flags, err := model.args(provider)
	if err != nil {
		return Native{}, err
	}
	epoch := m.epoch(serverID)
	if serverID == "" || m.cfg.Programs == nil || m.cfg.Grant == nil || m.cfg.CheckTarget == nil || !m.available(ctx, serverID, epoch) {
		return Native{}, errDenied
	}
	info := m.Probe(ctx, provider, override)
	if info.Problem != "" || !filepath.IsAbs(info.Path) || !filepath.IsAbs(m.cfg.Self) {
		return Native{}, errDenied
	}
	id, err := newID()
	if err != nil {
		return Native{}, errDenied
	}
	dir, err := os.MkdirTemp("", "davish-cli-")
	if err != nil {
		return Native{}, errors.New("assistant: cannot prepare local workspace")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		_ = os.Remove(dir)
		return Native{}, errDenied
	}
	args, config, err := nativeArgs(provider, m.cfg.Self, dir)
	args = append(args, flags...)
	// A CLI or user can change files and symlinks in this directory.
	// Stay inside the original workspace and leave new files alone.
	var original os.FileInfo
	var rel string
	if config != "" {
		rel, _ = filepath.Rel(dir, config)
		original, _ = root.Lstat(rel)
	}
	cleanup := func() {
		if original != nil {
			if f, e := root.Lstat(rel); e == nil && os.SameFile(f, original) {
				_ = root.Remove(rel)
			}
		}
		if provider == Agy {
			if folder, e := root.Lstat(".agents"); e == nil && folder.IsDir() {
				_ = root.Remove(".agents")
			}
		}
		info, _ := root.Stat(".")
		_ = root.Close()
		if f, e := os.Lstat(dir); e == nil && info != nil && os.SameFile(f, info) {
			_ = os.Remove(dir)
		}
	}
	if err != nil || !m.available(ctx, serverID, epoch) {
		cleanup()
		return Native{}, errDenied
	}
	token, revoke, err := m.grant(id, serverID)
	if err != nil {
		cleanup()
		return Native{}, errDenied
	}
	life, cancel := context.WithCancel(ctx)
	release := sync.OnceFunc(func() { cancel(); revoke() })
	env := append(Env(m.cfg.Environ(), info.Path, m.cfg.Home), "TERM=xterm-256color", "COLORTERM=truecolor", tokenEnv+"="+token)
	pty, exit, err := m.cfg.Programs.StartProgram(cols, rows, info.Path, args, env, dir)
	if err != nil {
		release()
		cleanup()
		return Native{}, errors.New("assistant: local CLI failed to start")
	}
	s := &session{id: id, serverID: serverID, nativePTY: pty, lifetime: life, revoke: release, done: make(chan struct{})}
	m.mu.Lock()
	m.sessions[id] = s
	m.mu.Unlock()
	stop := context.AfterFunc(ctx, func() { m.Stop(id) })
	go func() {
		code := <-exit
		stop()
		release()
		m.mu.Lock()
		delete(m.sessions, id)
		m.mu.Unlock()
		cleanup()
		close(s.done)
		m.cfg.Emit(Event{Kind: KindExit, Session: id, Failed: code != 0})
	}()
	if !m.available(life, serverID, epoch) {
		m.Stop(id)
		return Native{}, errDenied
	}
	return Native{Session: id, PTY: pty}, nil
}
