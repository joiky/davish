package assistant

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
)

func fakeAgy() int {
	switch os.Args[1] {
	case "--version":
		fmt.Println("1.6.4")
	case "--help":
		fmt.Fprintln(os.Stderr, "--settings --mode --no-server --sandbox --disable-slash-commands --input-format --output-format")
	default:
		for _, required := range []string{"--disable-slash-commands", "--no-server", "--sandbox", "plan", agySettings, "--input-format", "--output-format", "stream-json"} {
			if !slices.Contains(os.Args, required) {
				return 1
			}
		}
		if slices.Contains(os.Args, "--dangerously-skip-permissions") {
			return 2
		}
		in := bufio.NewScanner(os.Stdin)
		var e struct {
			Event   string
			Message struct{ Content string }
		}
		if !in.Scan() || json.Unmarshal(in.Bytes(), &e) != nil || e.Event != "user" || !strings.Contains(e.Message.Content, "hello") || in.Scan() {
			return 3
		}
		fmt.Println(`{"event":"step_update","step_update":{"text_delta":"unconfirmed"}}`)
		fmt.Println(`{"event":"result","result":{"status":"SUCCESS","response":"Agy answer"}}`)
	}
	return 0
}

func TestAgyCLI(t *testing.T) {
	f := newFixture(t, Agy)
	f.m.cfg.LookPath = func(string) (string, error) { return f.exe, nil }
	info := f.m.Probe(t.Context(), Agy, "")
	if info.Problem != "" || info.Version != "agy 1.6.4" || !strings.HasSuffix(info.Login, " login") {
		t.Fatal(info.Problem)
	}
	answer, err := f.m.complete(t.Context(), Agy, info.Path, f.dir, "hello\n/command")
	if err != nil || answer != "Agy answer" {
		t.Fatalf("answer %q: %v", answer, err)
	}
}

func TestAgyFailureIsPrivate(t *testing.T) {
	for _, line := range []string{
		`{"event":"result","result":{"status":"ERROR","response":"diagnostic","error":"details"}}`,
		`{"event":"result","result":{"status":"SUCCESS","response":"  "}}`,
		`{"event":"step_update","step_update":{"text_delta":"incomplete"}}`,
	} {
		if s, err := agyAnswer(strings.NewReader(line)); err == nil || s != "" {
			t.Fatalf("returned %q, %v", s, err)
		}
	}
}
