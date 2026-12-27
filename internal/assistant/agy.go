package assistant

import (
	"bufio"
	"encoding/json"
	"io"
	"strings"
)

// The managed chat exchanges only text and Davish tool results. Restrict
// native tools for this invocation without editing the user's settings.
const agySettings = `{"permissions":{"deny":["read_file(*)","write_file(*)","read_url(*)","execute_url(*)","command(*)","unsandboxed(*)","mcp(*)"]}}`

// The headless CLI also emits reasoning, diagnostics, step updates and
// partial text. Only the final successful answer belongs in the transcript.
func agyAnswer(r io.Reader) (string, error) {
	in := bufio.NewReader(r)
	for {
		line, err := readLine(in)
		var e struct {
			Event  string                            `json:"event"`
			Result struct{ Status, Response string } `json:"result"`
		}
		if json.Unmarshal(line, &e) == nil && e.Event == "result" {
			answer := strings.TrimSpace(e.Result.Response)
			if e.Result.Status == "SUCCESS" && answer != "" {
				return answer, nil
			}
			return "", errProvider
		}
		if err != nil {
			return "", errProvider
		}
	}
}
