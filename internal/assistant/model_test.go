package assistant

import (
	"slices"
	"testing"
)

func TestModelArgs(t *testing.T) {
	for _, tc := range []struct {
		provider string
		settings ModelSettings
		want     []string
	}{
		{Codex, ModelSettings{}, nil},
		{Codex, ModelSettings{Model: "gpt-5.4", Effort: "high", Fast: true, Verbosity: "low"}, []string{"--model", "gpt-5.4", "-c", `service_tier="fast"`, "-c", `model_verbosity="low"`, "-c", `model_reasoning_effort="high"`}},
		{Claude, ModelSettings{Model: "claude-opus-5-5", Effort: "max", Fast: true}, []string{"--model", "claude-opus-5-5", "--settings", `{"fastMode":true}`, "--effort", "max"}},
		{Agy, ModelSettings{Model: "gemini-pro-orchestrator", Effort: "none"}, []string{"--model", "gemini-pro-orchestrator", "--effort", "none"}},
	} {
		got, err := tc.settings.args(tc.provider)
		if err != nil || !slices.Equal(got, tc.want) {
			t.Errorf("%s: %q, %v", tc.provider, got, err)
		}
	}
}
func TestModelRejectsUnsupportedOptions(t *testing.T) {
	for _, tc := range []struct {
		provider string
		settings ModelSettings
	}{
		{Agy, ModelSettings{Fast: true}},
		{Claude, ModelSettings{Fast: true, Model: "sonnet"}},
		{Claude, ModelSettings{Verbosity: "medium"}},
		{Claude, ModelSettings{Effort: "none"}},
		{Codex, ModelSettings{Model: "--help"}},
		{Codex, ModelSettings{Effort: "high\nfoo"}},
		{Codex, ModelSettings{Verbosity: "invalid"}},
	} {
		if _, err := tc.settings.args(tc.provider); err == nil {
			t.Errorf("accepted %v", tc)
		}
	}
}
