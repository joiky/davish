package assistant

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"

	"davish/internal/mcp"
	"davish/internal/shellx"
	"davish/internal/term"
)

// Fixed diagnostics for managed chat. Do not resolve executables through
// the user's PATH, load shell startup files or inherit credentials.
func localCommands() []string {
	if runtime.GOOS == "windows" {
		return []string{"hostname", "whoami"}
	}
	cmds := []string{"pwd", "whoami", "id", "hostname", "uname -a", "uptime", "date", "df -h", "ls", "ls -la"}
	if runtime.GOOS == "darwin" {
		cmds = append(cmds, "sw_vers")
	}
	return cmds
}

func localProgram(command string) (shellx.Command, error) {
	commands := localCommands()
	i := slices.Index(commands, command)
	if i < 0 {
		return shellx.Command{}, errDenied
	}
	args := strings.Fields(commands[i])
	paths := systemDirs()
	if runtime.GOOS == "windows" {

		args[0] += ".exe"
	}
	for _, dir := range paths {
		path := filepath.Join(dir, args[0])
		if filepath.IsAbs(path) && isProgram(path) {
			return shellx.Cmd(path, args[1:]...), nil
		}
	}
	return shellx.Command{}, errDenied
}

type localOutput struct{ data []byte }

func (b *localOutput) Write(p []byte) (int, error) {
	b.data = append(b.data, p[:min(len(p), maxResultText+1-len(b.data))]...)
	return len(p), nil
}

func runLocal(ctx context.Context, home, command string) (string, error) {
	program, err := localProgram(command)
	if err != nil || !filepath.IsAbs(home) {
		return "", errDenied
	}
	child, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	argv := program.Args()
	cmd := exec.CommandContext(child, argv[0], argv[1:]...) //nolint:gosec // only absolute system binaries and fixed arguments above
	cmd.Dir = home
	cmd.Env = []string{"PATH=/bin:/usr/bin", "LANG=C"}
	if runtime.GOOS == "windows" {
		cmd.Env = []string{"SystemRoot=" + os.Getenv("SystemRoot")}
	}
	cmd.WaitDelay = time.Second
	hide(cmd)
	output := &localOutput{}
	cmd.Stdout = output
	if err := cmd.Run(); err != nil || child.Err() != nil {
		return "", errDenied
	}
	return clip(strings.TrimSpace(string(output.data)), maxResultText), nil
}

func (m *Manager) localTool(id, serverID string) mcp.Tool {
	return mcp.Tool{
		Name: "run_local", Description: "Ask for approval to run a fixed diagnostic on the user's local computer, in their home directory. Only use when explicitly asked about the local computer, never for the remote server.",
		Schema: map[string]any{"type": "object", "properties": map[string]any{"command": map[string]any{"type": "string", "enum": localCommands()}}, "required": []string{"command"}, "additionalProperties": false},
		Call: func(ctx context.Context, raw json.RawMessage) (string, error) {
			return m.action(ctx, id, serverID, "run_local", raw)
		},
	}
}

var directCommand = regexp.MustCompile(`(?i)^(?:请)?(?:在)?(本机|本地|远程|当前终端|local|remote)?[ ]*(?:运行|执行|run|execute)[ ]*(?:命令)?[ :：]+([^\r\n]+)$`)

// directDiagnostic recognizes only a complete user command. Its result is
// displayed as plain terminal output and never added to the CLI transcript.
func directDiagnostic(text string) (string, string) {
	parts := directCommand.FindStringSubmatch(text)
	if parts == nil {
		return "", ""
	}
	switch strings.ToLower(parts[1]) {
	case "本机", "本地", "local":
		if slices.Contains(localCommands(), parts[2]) {
			return "run_local", parts[2]
		}
	default:
		if term.DiagnosticLine(parts[2]) != "" {
			return "run_terminal", parts[2]
		}
	}
	return "", ""
}

func (m *Manager) direct(s *session, tool, command string) {
	id, err := newID()
	if err == nil {
		input, _ := json.Marshal(actionInput{Server: s.serverID, Command: command})
		m.cfg.Emit(Event{Session: s.id, Kind: KindTool, ID: id, Tool: tool, Input: input, Direct: true})
		var out string
		out, err = m.act(s.lifetime, s.id, s.serverID, tool, input, true)
		m.cfg.Emit(Event{Session: s.id, Kind: KindToolResult, ID: id, Text: out, Failed: err != nil, Direct: true})
	}
	s.mu.Lock()
	s.busy = false
	s.mu.Unlock()
	m.cfg.Emit(Event{Session: s.id, Kind: KindDone, Failed: err != nil, Direct: true})
}

func localPrompt() string {
	return fmt.Sprintf("When asked explicitly about the local computer, use run_local (command). Allowed run_local commands: %s. ", strings.Join(localCommands(), ", "))
}
