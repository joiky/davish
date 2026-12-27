package assistant

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"
	"unicode"

	"davish/internal/audit"
	"davish/internal/docker"
	"davish/internal/mcp"
	"davish/internal/svc"
	"davish/internal/term"
)

// ChangeRunner accepts only the exact shellx line returned by a planner.
type ChangeRunner interface {
	RunLine(ctx context.Context, serverID, app, line string) (audit.Result, error)
}

// ContainerPlanner resolves the exact runtime used by the Docker app.
type ContainerPlanner interface {
	PlanAction(ctx context.Context, serverID, name, action string) (docker.Plan, error)
}

type actionInput struct {
	Server  string `json:"server"`
	Command string `json:"command,omitempty"`
	App     string `json:"app,omitempty"`
	Target  string `json:"target,omitempty"`
	Action  string `json:"action,omitempty"`
}

func (m *Manager) appTools(id, serverID string) []mcp.Tool {
	var tools []mcp.Tool
	for _, a := range []struct {
		name, description string
		required          []string
	}{
		{"list_apps", "List Davish apps for this server with their ids, open state and available actions. Refresh this list after opening a window.", nil},
		{"open_app", "Open or focus an app. Optional target selects a unit (services), container (docker), folder (files), file (editor), mount (disk), key filter (keys), package id (packages) or log source (logs: journal, unit.service or docker:NAME).", []string{"app"}},
		{"app_action", "Invoke an action returned by list_apps for the front window of an app. For services or docker, start, stop and restart require an exact target and user confirmation. No arbitrary commands.", []string{"app", "action"}},
	} {
		props := map[string]any{}
		schema := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
		if len(a.required) > 0 {
			schema["required"] = a.required
			for _, field := range append(a.required, "target") {
				props[field] = map[string]any{"type": "string"}
			}
		}
		tools = append(tools, mcp.Tool{
			Name: a.name, Description: a.description, Schema: schema,
			ReadOnly: a.name == "list_apps", Destructive: a.name == "app_action",
			Call: func(ctx context.Context, raw json.RawMessage) (string, error) {
				return m.action(ctx, id, serverID, a.name, raw)
			},
		})
	}
	return tools
}

var actionID = regexp.MustCompile(`^[a-z][a-zA-Z0-9]{0,40}$`)

// prepare rejects any command supplied for an app. Only the existing
// service and container planners can produce the line reviewed by the user.
// Executing that same line pins the runtime even if the app selection changes.
func (m *Manager) prepare(ctx context.Context, name string, in *actionInput) error {
	switch name {
	case "open_terminal", "list_apps", "run_terminal", "run_local":
		if in.App != "" || in.Target != "" || in.Action != "" {
			return errDenied
		}
		if name == "run_local" {
			_, err := localProgram(in.Command)
			return err
		}
		if name == "run_terminal" {
			if term.DiagnosticLine(in.Command) == "" {
				return errDenied
			}
		} else if in.Command != "" {
			return errDenied
		}
		return nil
	case "open_app", "app_action":
		if in.Command != "" || !actionID.MatchString(in.App) || len(in.Target) > 1024 || strings.IndexFunc(in.Target, unicode.IsControl) >= 0 {
			return errDenied
		}
		if name == "open_app" {
			if in.Action != "" {
				return errDenied
			}
			return nil
		}
	default:
		return errDenied
	}
	if !actionID.MatchString(in.Action) {
		return errDenied
	}
	switch in.Action {
	case "start", "stop", "restart":
		if in.Target == "" || m.cfg.Run == nil {
			return errDenied
		}
	default:
		if in.Target != "" {
			return errDenied
		}
		return nil
	}
	switch in.App {
	case "services":
		plan, err := svc.PlanAction(in.Target, in.Action)
		if err != nil {
			return errDenied
		}
		in.Command = plan.Command
	case "docker":
		if m.cfg.Containers == nil || docker.CheckName(in.Target) != nil {
			return errDenied
		}
		plan, err := m.cfg.Containers.PlanAction(ctx, in.Server, in.Target, in.Action)
		if err != nil {
			return errDenied
		}
		in.Command = plan.Command
	default:
		return errDenied
	}
	if in.Command == "" {
		return errDenied
	}
	return nil
}
