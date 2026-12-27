package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"davish/internal/audit"
	"davish/internal/docker"
)

type testActions struct {
	calls  []string
	engine string
	fail   bool
}

func (x *testActions) RunLine(ctx context.Context, serverID, app, line string) (audit.Result, error) {
	if !audit.IsChanging(ctx) || serverID != "one" || app != "assistant" {
		return audit.Result{}, errors.New("unscoped change")
	}
	x.calls = append(x.calls, line)
	if x.fail {
		return audit.Result{Exit: 1}, nil
	}
	return audit.Result{}, nil
}
func (x *testActions) PlanAction(_ context.Context, _ string, name, action string) (docker.Plan, error) {
	if name != "web" || action != "restart" {
		return docker.Plan{}, errors.New("wrong operation")
	}
	if x.engine == "podman" {
		return docker.Plan{Command: "podman restart web"}, nil
	}
	return docker.Plan{Command: "docker restart web"}, nil
}

func TestAppChangesBindApprovalToPlan(t *testing.T) {
	for _, tt := range []struct {
		name, app, action, target, want, reply string
		fail                                   bool
	}{
		{"service", "services", "stop", "web.service", "systemctl stop web.service", "approved", false},
		{"runtime", "docker", "restart", "web", "podman restart web", "approved", false},
		{"cancel", "services", "start", "web.service", "systemctl start web.service", "", false},
		{"bogus approval", "services", "restart", "web.service", "systemctl restart web.service", "terminal-id", false},
		{"failure", "services", "stop", "web.service", "systemctl stop web.service", "approved", true},
		{"glob", "services", "stop", "*.service", "", "approved", false},
		{"compound", "services", "stop", "web.service; date", "", "approved", false},
		{"flag", "docker", "restart", "--all", "", "approved", false},
		{"delete", "docker", "rm", "web", "", "approved", false},
		{"open only", "files", "start", "web", "", "approved", false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			exec := &testActions{engine: "podman", fail: tt.fail}
			var shown string
			var m *Manager
			m = New(Config{Run: exec, Containers: exec, CheckTarget: func(string) error { return nil }, Emit: func(e Event) {
				if e.Kind != KindRequest {
					return
				}
				var plan actionInput
				if json.Unmarshal(e.Input, &plan) != nil || plan.Server != "one" || plan.Target != tt.target || plan.Action != tt.action || len(exec.calls) > 0 {
					t.Fatal("changed before approval or wrong target")
				}
				shown = plan.Command
				exec.engine = "docker"
				m.Respond(e.ID, tt.reply)
			}})
			m.sessions["a"] = &session{serverID: "one", lifetime: t.Context()}
			args, _ := json.Marshal(actionInput{App: tt.app, Action: tt.action, Target: tt.target})
			got, err := m.appTools("a", "one")[2].Call(t.Context(), args)
			if shown != tt.want {
				t.Fatalf("review: %q", shown)
			}
			approved := tt.reply == "approved" && tt.want != ""
			if approved && (len(exec.calls) != 1 || exec.calls[0] != shown) || !approved && len(exec.calls) != 0 {
				t.Fatal("ran an unapproved command")
			}
			if (err == nil && got != "") != (approved && !tt.fail) {
				t.Fatal("incorrect completion")
			}
		})
	}
}

func TestDesktopToolsValidateInput(t *testing.T) {
	m := New(Config{})
	for _, tt := range []struct {
		name  string
		input actionInput
	}{
		{"open_app", actionInput{App: "docker", Command: "date"}},
		{"app_action", actionInput{App: "docker", Action: "refresh", Command: "pwd"}},
		{"open_app", actionInput{App: "files", Target: "path\nother"}},
		{"list_apps", actionInput{App: "files"}},
		{"run_terminal", actionInput{App: "terminal", Command: "pwd"}},
		{"app_action", actionInput{App: "docker", Action: "stop", Target: "x"}},
	} {
		if m.prepare(t.Context(), tt.name, &tt.input) == nil {
			t.Fatalf("accepted bad input to %s", tt.name)
		}
	}
}
