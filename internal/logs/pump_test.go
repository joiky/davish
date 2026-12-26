package logs

import (
	"io"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"davish/internal/events"
)

type batches []Lines

func (b *batches) Emit(name string, payload any) {
	if name == events.LogsLine {
		*b = append(*b, payload.(Lines))
	}
}

func TestPumpBoundedBursts(t *testing.T) {
	const (
		id       = "stream"
		maxBytes = 256 << 10
		lines    = 3*maxBatch + 5
	)
	synctest.Test(t, func(t *testing.T) {
		var input strings.Builder
		for i := range lines {
			input.WriteString(strconv.Itoa(i))
			input.WriteByte('\n')
		}
		input.WriteString(strings.Repeat(strings.Repeat("x", MaxLine)+"\n", 2*maxBytes/MaxLine))
		input.WriteString("tail")
		var got batches
		s := &Service{emit: &got}
		start := time.Now()
		s.pump(id, KindFile, &stream{}, strings.NewReader(input.String()), strings.NewReader(""), "", false)
		var out strings.Builder
		for _, batch := range got {
			if batch.StreamID != id || len(batch.Lines) == 0 || len(batch.Lines) > maxBatch {
				t.Fatalf("unexpected packet of %d lines", len(batch.Lines))
			}
			size := 0
			for _, line := range batch.Lines {
				size += len(line)
				out.WriteString(line)
				out.WriteByte('\n')
			}
			if size > maxBytes {
				t.Errorf("oversized packet of %d bytes", size)
			}
		}
		if out.String() != input.String()+"\n" {
			t.Error("lines were lost or reordered")
		}
		if time.Since(start) < 3*flushEvery {
			t.Error("an entire burst was replayed without pacing at EOF")
		}
	})
}

func TestPumpFlushesPartialBatchesOnExit(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var got batches
		s := &Service{emit: &got}
		start := time.Now()
		s.pump("short", KindFile, &stream{}, strings.NewReader("one\n"), strings.NewReader("two"), "", false)
		if len(got) != 1 || len(got[0].Lines) != 2 || time.Since(start) != 0 {
			t.Fatal("a small final batch should be delivered at EOF without waiting for a tick")
		}
	})
}

func TestPumpFlushesWhileStreamStaysOpen(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		r, w := io.Pipe()
		defer func() { _ = w.Close() }()
		var got batches
		s := &Service{emit: &got}
		go s.pump("live", KindJournal, &stream{}, r, strings.NewReader(""), "", false)
		for _, line := range []string{"first", "after idle"} {
			if _, err := io.WriteString(w, line+"\n"); err != nil {
				t.Fatal(err)
			}
			time.Sleep(flushEvery)
			synctest.Wait()
			time.Sleep(10 * flushEvery)
		}
		if len(got) != 2 || got[0].Lines[0] != "first" || got[1].Lines[0] != "after idle" {
			t.Fatal("the stream must flush both sides of a quiet interval before EOF")
		}
	})
}
