package assistant

import (
	"reflect"
	"testing"
)

func TestCatalog(t *testing.T) {
	for _, tc := range []struct {
		provider, data string
		want           []ModelOption
	}{
		{Codex, `{"models":[{"slug":"new-model","visibility":"list","support_verbosity":true,"additional_speed_tiers":["fast"],"supported_reasoning_levels":[{"effort":"persistent"},{"effort":"ultra"},{"effort":"invalid"}]},{"slug":"hidden","visibility":"hide"},{"slug":"--flag"},{"slug":"new-model"}]}`, []ModelOption{{"new-model", "new-model", []string{"persistent", "ultra"}, true, true}}},
		{Claude, `{"type":"control_response","response":{"request_id":"models","response":{"models":[{"value":"default","displayName":"Default","supportsFastMode":true,"supportedEffortLevels":["max"]},{"value":"next[1m]"}]}}}`, []ModelOption{{"", "Default", []string{"max"}, true, false}, {"next[1m]", "next[1m]", []string{}, false, false}}},
		{Agy, "unrelated output\nnew-id\tNew Name\r\n", []ModelOption{{"new-id", "New Name", []string{}, false, false}}},
	} {
		if got := parseModels(tc.provider, []byte(tc.data)); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: %+v", tc.provider, got)
		}
	}
	if got := agyLevels("  --effort   Effort (low|medium|unknown|max)"); !reflect.DeepEqual(got, []string{"low", "medium", "max"}) {
		t.Errorf("levels %v", got)
	}
}
