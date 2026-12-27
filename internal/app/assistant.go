package app

import (
	"os"
	"path/filepath"

	"davish/internal/assistant"
	"davish/internal/events"
	"davish/internal/store"
)

// newAssistant wires the Assistant's agent (ADR 0049): local AI CLIs,
// reading only the server selected for each conversation.
func (a *App) newAssistant(dir string) *assistant.Manager {
	local, err := store.LocalDir()
	if err != nil {
		local = dir
	}
	home, _ := os.UserHomeDir()
	self, err := os.Executable()
	if err != nil {
		self = "Davish"
	}
	return assistant.New(assistant.Config{
		Dir: filepath.Join(local, "assistant"), Home: home, Self: self,
		Grant: a.mcp, Tools: a.mcp.ReadTools,
		Emit: func(e assistant.Event) { emitter{a}.Emit(events.AssistantEvent, e) },
		Log:  a.log,
	})
}

// AssistantFind checks the selected local CLI and its login.
func (a *App) AssistantFind(provider, cliPath string) assistant.Info {
	if a.lock.Check() != nil {
		return assistant.Info{Problem: "broken"}
	}
	return a.assistant.Probe(a.ctx, provider, cliPath)
}

// AssistantStart begins a conversation about serverID and returns its id;
// its events arrive as assistant:event.
func (a *App) AssistantStart(provider, serverID, cliPath string) (string, error) {
	if err := a.lock.Check(); err != nil {
		return "", err
	}
	return a.assistant.Open(a.ctx, provider, serverID, cliPath)
}

// AssistantSend asks the next question in a conversation.
func (a *App) AssistantSend(id, text string) error {
	if err := a.lock.Check(); err != nil {
		return err
	}
	return a.assistant.Send(id, text)
}

// AssistantStop ends a conversation.
func (a *App) AssistantStop(id string) {
	a.assistant.Stop(id)
}
