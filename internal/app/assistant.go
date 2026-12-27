package app

import (
	"os"
	"path/filepath"

	"davish/internal/assistant"
	"davish/internal/audit"
	"davish/internal/events"
	"davish/internal/store"
)

// newAssistant wires the Assistant's agent (ADR 0049): local AI CLIs,
// limited to the server selected for each conversation.
func (a *App) newAssistant(dir string, runner *audit.Runner) *assistant.Manager {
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
		Run: runner, Containers: a.docker, Terminal: a.terms, Programs: a.terms, Audit: a.audit,
		Grant: a.mcp, Tools: a.mcp.ReadTools, CheckTarget: a.mcp.CheckTarget,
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

// AssistantModels queries the local CLI without starting a conversation.
func (a *App) AssistantModels(provider, cliPath string) []assistant.ModelOption {
	if a.lock.Check() != nil {
		return nil
	}
	return a.assistant.Models(a.ctx, provider, cliPath)
}

// AssistantStart begins a conversation about serverID and returns its id;
// its events arrive as assistant:event.
func (a *App) AssistantStart(provider, serverID, cliPath string, model assistant.ModelSettings) (string, error) {
	if err := a.lock.Check(); err != nil {
		return "", err
	}
	return a.assistant.Open(a.ctx, provider, serverID, cliPath, model)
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

// AssistantRespond answers a single request from the live Davish UI.
// An empty result rejects it. No provider can call this binding.
func (a *App) AssistantRespond(id, result string) {
	if a.lock.Check() != nil {
		result = ""
	}
	a.assistant.Respond(id, result)
}

// AssistantNative starts the chosen provider in a local terminal tab.
func (a *App) AssistantNative(provider, serverID, cliPath string, cols, rows int, model assistant.ModelSettings) (assistant.Native, error) {
	if err := a.lock.Check(); err != nil {
		return assistant.Native{}, err
	}
	return a.assistant.StartNative(a.ctx, provider, serverID, cliPath, cols, rows, model)
}
