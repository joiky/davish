package assistant

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// ModelOption is the only part of a CLI catalog exposed to the webview.
// In particular Claude's initialization also returns account information.
type ModelOption struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Efforts   []string `json:"efforts"`
	Fast      bool     `json:"fast"`
	Verbosity bool     `json:"verbosity"`
}

const initializeModels = `{"type":"control_request","request_id":"models","request":{"subtype":"initialize"}}` + "\n"

// Models queries the installed CLI without sending a user turn or granting tools.
func (m *Manager) Models(ctx context.Context, provider, override string) []ModelOption {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var exe, input string
	var args []string
	switch provider {
	case Codex:
		exe = providerPath(Codex, m.cfg.Home, m.cfg.LookPath)
		args = []string{"debug", "models"}
	case Agy:
		exe = providerPath(Agy, m.cfg.Home, m.cfg.LookPath)
		args = []string{"models"}
	case Claude:
		var err error
		exe, _, err = m.program(ctx, override)
		if err != nil {
			return nil
		}
		args = []string{"--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands"}
		input = initializeModels
	default:
		return nil
	}
	if !filepath.IsAbs(exe) {
		return nil
	}
	cmd := exec.CommandContext(ctx, exe, args...) //nolint:gosec // fixed catalog queries, no shell or user prompt
	cmd.Dir = m.cfg.Home
	cmd.Env = Env(m.cfg.Environ(), exe, m.cfg.Home)
	cmd.Stdin = strings.NewReader(input)
	cmd.WaitDelay = stopWait
	hide(cmd)
	var out catalogOutput
	cmd.Stdout = &out
	if cmd.Run() != nil || ctx.Err() != nil {
		return nil
	}
	models := parseModels(provider, out.data.Bytes())
	if provider == Agy && len(models) > 0 {
		// agy models lists IDs and labels. The CLI advertises --effort separately.
		if help, err := m.probe(ctx, exe, "--help"); err == nil {
			levels := agyLevels(string(help))
			for i := range models {
				models[i].Efforts = levels
			}
		}
	}
	return models
}

type catalogOutput struct{ data bytes.Buffer }

func (o *catalogOutput) Write(p []byte) (int, error) {
	if len(p) > (16<<20)-o.data.Len() {
		return 0, io.ErrShortWrite
	}
	return o.data.Write(p)
}

func agyLevels(help string) []string {
	levels := []string{}
	for line := range strings.Lines(help) {
		if !strings.HasPrefix(strings.TrimSpace(line), "--effort ") {
			continue
		}
		_, tail, _ := strings.Cut(line, "(")
		choices, _, _ := strings.Cut(tail, ")")
		for choice := range strings.SplitSeq(choices, "|") {
			choice = strings.TrimSpace(choice)
			if _, err := (ModelSettings{Effort: choice}).args(Agy); choice != "" && err == nil && !slices.Contains(levels, choice) {
				levels = append(levels, choice)
			}
		}
	}
	return levels
}

func parseModels(provider string, data []byte) []ModelOption {
	var result []ModelOption
	seen := map[string]bool{}
	add := func(id, name string, efforts []string, fast, verbosity bool) {
		if seen[id] || !modelID.MatchString(id) {
			return
		}
		seen[id] = true
		if name == "" || len(name) > 160 || strings.ContainsAny(name, "\r\n\t") {
			name = id
		}
		if provider == Claude && id == "default" {
			id = ""
		}
		levels := []string{}
		for _, level := range efforts {
			if level != "" && !slices.Contains(levels, level) {
				if _, err := (ModelSettings{Effort: level}).args(provider); err == nil {
					levels = append(levels, level)
				}
			}
		}
		result = append(result, ModelOption{id, name, levels, fast, verbosity})
	}
	switch provider {
	case Codex:
		var catalog struct {
			Models []struct {
				Slug       string
				Display    string `json:"display_name"`
				Visibility string
				Levels     []struct{ Effort string } `json:"supported_reasoning_levels"`
				Tiers      []string                  `json:"additional_speed_tiers"`
				Verbosity  bool                      `json:"support_verbosity"`
			}
		}
		if json.Unmarshal(data, &catalog) != nil {
			return nil
		}
		for _, model := range catalog.Models {
			if model.Visibility != "" && model.Visibility != "list" {
				continue
			}
			var levels []string
			for _, l := range model.Levels {
				levels = append(levels, l.Effort)
			}
			add(model.Slug, model.Display, levels, slices.Contains(model.Tiers, "fast"), model.Verbosity)
		}
	case Claude:
		for line := range bytes.Lines(data) {
			var event struct {
				Type     string
				Response struct {
					ID       string `json:"request_id"`
					Response struct {
						Models []struct {
							Value, DisplayName    string
							SupportedEffortLevels []string
							SupportsFastMode      bool
						}
					}
				}
			}
			if json.Unmarshal(line, &event) != nil || event.Type != "control_response" || event.Response.ID != "models" {
				continue
			}
			for _, model := range event.Response.Response.Models {
				add(model.Value, model.DisplayName, model.SupportedEffortLevels, model.SupportsFastMode, false)
			}
		}
	case Agy:
		for line := range strings.Lines(string(data)) {
			id, name, ok := strings.Cut(strings.TrimSpace(line), "\t")
			if ok {
				add(id, strings.TrimSpace(name), nil, false, false)
			}
		}
	}
	return result
}
