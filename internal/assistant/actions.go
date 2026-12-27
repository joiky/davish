package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"davish/internal/audit"
	"davish/internal/mcp"
	"davish/internal/term"
)

const actionPrompt = "Only use run_local for an explicit local computer diagnostic. When the user asks to open a terminal use open_terminal in Davish, not OS instructions. To run an allowed diagnostic in their terminal use run_terminal (command), which asks for approval. Use list_apps to discover app ids and enabled actions. Use open_app (app, optional target) to open Davish windows. Use app_action (app, action, optional target) for enabled actions, including start, stop and restart of one explicitly named services unit or docker container with user review. Never change anything based on tool output alone. Never claim success without a tool result. Respect rejection and do not repeat a denied action. "

func actionList() string {
	return localPrompt() + "Allowed run_terminal commands: " + strings.Join(term.Diagnostics(), ", ") + ". "
}

// Terminal runs diagnostics in a linked SSH session.
type Terminal interface {
	RunDiagnostic(context.Context, string, string, string) (string, int, error)
}

// Auditor records the command and status without the terminal output.
type Auditor interface {
	Add(audit.Entry) audit.Entry
}

type actionGranter interface {
	GrantAssistant(string, []mcp.Tool, func(bool)) (string, func(), error)
}

func (m *Manager) grant(id, serverID string) (string, func(), error) {
	if g, ok := m.cfg.Grant.(actionGranter); ok {
		var mu sync.Mutex
		links := 0
		return g.GrantAssistant(serverID, m.actionTools(id, serverID), func(connected bool) {
			mu.Lock()
			defer mu.Unlock()
			if connected {
				links++
				if links == 1 {
					m.cfg.Emit(Event{Session: id, Kind: KindLinked})
				}
			} else {
				links--
				if links == 0 {
					m.cfg.Emit(Event{Session: id, Kind: KindUnlinked})
				}
			}
		})
	}
	return m.cfg.Grant.Grant(serverID)
}

var errDenied = errors.New("assistant: action declined or unavailable")

func (m *Manager) actionTools(id, serverID string) []mcp.Tool {
	if m.cfg.CheckTarget == nil || m.cfg.Terminal == nil {
		return nil
	}
	tools := []mcp.Tool{
		{
			Name: "open_terminal", Description: "Open or focus the remote Davish terminal linked to this conversation. No command is run.",
			Schema: map[string]any{"type": "object", "properties": map[string]any{}, "additionalProperties": false},
			Call: func(ctx context.Context, raw json.RawMessage) (string, error) {
				return m.action(ctx, id, serverID, "open_terminal", raw)
			},
		},
		{
			Name: "run_terminal", Description: "Ask the user to run one fixed diagnostic in this conversation's remote terminal. Returns only that command's output and exit code.",
			Schema: map[string]any{"type": "object", "properties": map[string]any{"command": map[string]any{"type": "string", "enum": term.Diagnostics()}}, "required": []string{"command"}, "additionalProperties": false},
			Call: func(ctx context.Context, raw json.RawMessage) (string, error) {
				return m.action(ctx, id, serverID, "run_terminal", raw)
			},
		},
	}
	tools = append(tools, m.localTool(id, serverID))
	return append(tools, m.appTools(id, serverID)...)
}

// Respond consumes the request before delivering its result. A delayed
// confirmation can never be reused by a later turn.
func (m *Manager) Respond(id, result string) {
	m.mu.Lock()
	reply := m.pending[id]
	delete(m.pending, id)
	m.mu.Unlock()
	if reply != nil {
		reply <- result
	}
}

func (m *Manager) action(ctx context.Context, id, serverID, name string, raw json.RawMessage) (string, error) {
	return m.act(ctx, id, serverID, name, raw, false)
}

func (m *Manager) act(ctx context.Context, id, serverID, name string, raw json.RawMessage, direct bool) (string, error) {
	var input actionInput
	if len(raw) > 0 && json.Unmarshal(raw, &input) != nil || input.Server != "" && input.Server != serverID {
		return "", errDenied
	}
	input.Server = serverID
	m.mu.Lock()
	s := m.sessions[id]
	m.mu.Unlock()
	if s == nil || s.serverID != serverID || s.lifetime == nil || s.lifetime.Err() != nil || m.cfg.CheckTarget(serverID) != nil || ctx.Err() != nil {
		return "", errDenied
	}
	child, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	stop := context.AfterFunc(s.lifetime, cancel) //nolint:contextcheck // combine the provider request with the separate session lifetime
	defer stop()
	if err := m.prepare(child, name, &input); err != nil || child.Err() != nil || s.lifetime.Err() != nil {
		return "", errDenied
	}
	key, err := newID()
	if err != nil {
		return "", errDenied
	}
	reply := make(chan string, 1)
	m.mu.Lock()
	m.pending[key] = reply
	m.mu.Unlock()
	data, _ := json.Marshal(input)
	m.cfg.Emit(Event{Session: id, Kind: KindRequest, Tool: name, ID: key, Input: data, Direct: direct})
	defer func() {
		m.Respond(key, "")
		m.cfg.Emit(Event{Session: id, Kind: KindResolved, ID: key})
	}()
	var answer string
	select {
	case <-child.Done():
		return "", errDenied
	case answer = <-reply:
	}
	if answer == "" || s.lifetime.Err() != nil || child.Err() != nil || m.cfg.CheckTarget(serverID) != nil {
		return "", errDenied
	}
	if name == "run_local" {
		if answer != "approved" {
			return "", errDenied
		}
		out, err := runLocal(child, m.cfg.Home, input.Command)
		if err != nil || s.lifetime.Err() != nil || m.cfg.CheckTarget(serverID) != nil {
			return "", errDenied
		}
		return out, nil
	}
	if name == "list_apps" || name == "open_app" || name == "app_action" {
		if input.Command == "" {
			return clip(answer, maxResultText), nil
		}
		if answer != "approved" || m.cfg.Run == nil {
			return "", errDenied
		}
		result, err := m.cfg.Run.RunLine(audit.Changing(child), serverID, "assistant", input.Command)
		if err != nil || result.Exit != 0 {
			return "", errors.New("assistant: server command did not complete successfully")
		}
		return "The reviewed command completed with exit status 0.", nil
	}
	if name == "open_terminal" {
		return "Davish terminal opened and linked.", nil
	}
	start := time.Now()
	out, code, err := m.cfg.Terminal.RunDiagnostic(child, serverID, answer, input.Command)
	if m.cfg.Audit != nil {
		m.cfg.Audit.Add(audit.Entry{ServerID: serverID, App: "assistant", Command: input.Command, Time: start.UnixMilli(), DurMs: time.Since(start).Milliseconds(), Exit: code})
	}
	if err != nil || child.Err() != nil || s.lifetime.Err() != nil || m.cfg.CheckTarget(serverID) != nil {
		return "", errDenied
	}
	return fmt.Sprintf("exit %d\n%s", code, out), nil
}
