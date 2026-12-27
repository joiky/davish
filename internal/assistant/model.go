package assistant

import (
	"regexp"
	"slices"
)

// ModelSettings contains only per-session inference options. Never accept
// arbitrary CLI flags or settings objects from the webview.
type ModelSettings struct {
	Model     string `json:"model"`
	Effort    string `json:"effort"`
	Fast      bool   `json:"fast"`
	Verbosity string `json:"verbosity"`
}

var modelID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_./:+-]{0,119}(\[1m\])?$`)

func (s ModelSettings) args(provider string) ([]string, error) {
	var args []string
	if s.Model != "" {
		if !modelID.MatchString(s.Model) {
			return nil, errDenied
		}
		args = append(args, "--model", s.Model)
	}
	levels := []string{"low", "medium", "high", "xhigh"}
	switch provider {
	case Codex:
		levels = append(levels, "minimal", "none")
		if s.Fast {
			args = append(args, "-c", `service_tier="fast"`)
		}
		if s.Verbosity != "" {
			if !slices.Contains([]string{"low", "medium", "high"}, s.Verbosity) {
				return nil, errDenied
			}
			args = append(args, "-c", `model_verbosity="`+s.Verbosity+`"`)
		}
	case Claude:
		levels = append(levels, "max")
		if s.Fast {
			if s.Model != "claude-opus-5-5" {
				return nil, errDenied
			}
			args = append(args, "--settings", `{"fastMode":true}`)
		}
	case Agy:
		levels = append(levels, "none", "max")
	default:
		return nil, errDenied
	}
	if provider != Codex && s.Verbosity != "" || provider == Agy && s.Fast {
		return nil, errDenied
	}
	if s.Effort != "" {
		if !slices.Contains(levels, s.Effort) {
			return nil, errDenied
		}
		if provider == Codex {
			args = append(args, "-c", `model_reasoning_effort="`+s.Effort+`"`)
		} else {
			args = append(args, "--effort", s.Effort)
		}
	}
	return args, nil
}
