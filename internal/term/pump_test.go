package term

import (
	"bytes"
	"encoding/base64"
	"io"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"davish/internal/events"
)

const (
	testSession = "pump"
	batchLimit  = 128 << 10
)

type packets struct {
	mu   sync.Mutex
	data []Data
}

func (p *packets) Emit(name string, payload any) {
	if name == events.TermData {
		p.mu.Lock()
		p.data = append(p.data, payload.(Data))
		p.mu.Unlock()
	}
}

func (p *packets) count() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.data)
}

func (p *packets) bytes(t *testing.T) []byte {
	t.Helper()
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []byte
	for _, d := range p.data {
		b, err := base64.StdEncoding.DecodeString(d.B64)
		if d.ID != testSession || err != nil || len(b) == 0 || len(b) > batchLimit {
			t.Fatalf("invalid terminal packet of %d bytes, decode error %v", len(b), err)
		}
		out = append(out, b...)
	}
	return out
}

func TestPumpInteractiveAndBatched(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		r, w := io.Pipe()
		defer func() { _ = w.Close() }()
		var got packets
		s := &Service{emit: &got}
		go s.pump(testSession, r)
		write := func(text string) {
			t.Helper()
			if _, err := io.WriteString(w, text); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
		}
		write("prompt")
		if got.count() != 0 {
			t.Fatal("startup output must leave time for the session ID to reach the UI")
		}
		time.Sleep(4*flushEvery + time.Millisecond)
		write("a")
		if string(got.bytes(t)) != "prompta" {
			t.Error("first echo after idle waited for a timer")
		}
		write("b")
		write("c")
		if got.count() != 2 {
			t.Error("unexpected extra packets during a burst")
		}
		time.Sleep(flushEvery)
		synctest.Wait()
		if string(got.bytes(t)) != "promptabc" || got.count() != 3 {
			t.Error("burst was not delivered in a single frame")
		}
		write("d")
		if err := w.Close(); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if string(got.bytes(t)) != "promptabcd" {
			t.Error("missing final bytes at EOF")
		}
	})
}

func TestPumpBoundsPacketsWithoutDroppingOutput(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		// An odd-length pattern splits UTF-8, NUL and invalid bytes across reads.
		input := bytes.Repeat([]byte("文\x00\xff"), batchLimit)
		var got packets
		s := &Service{emit: &got}
		start := time.Now()
		s.pump(testSession, bytes.NewReader(input))
		if !bytes.Equal(got.bytes(t), input) {
			t.Fatal("terminal output changed")
		}
		if time.Since(start) < 4*flushEvery {
			t.Fatal("a large stream flooded the bridge without pacing")
		}
	})
}

func TestPumpEmpty(t *testing.T) {
	var got packets
	s := &Service{emit: &got}
	s.pump(testSession, bytes.NewReader(nil))
	if got.count() != 0 {
		t.Fatal("unexpected empty event")
	}
}

func BenchmarkPumpFrame(b *testing.B) {
	frame := bytes.Repeat([]byte("test"), batchLimit/4)
	b.SetBytes(int64(len(frame)))
	b.ReportAllocs()
	var out packets
	s := &Service{emit: &out}
	for b.Loop() {
		out.data = out.data[:0]
		s.pump(testSession, bytes.NewReader(frame))
	}
}
