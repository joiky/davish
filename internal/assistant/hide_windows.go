package assistant

import (
	"os/exec"
	"syscall"

	"golang.org/x/sys/windows"
)

// createNoWindow keeps a console program from opening a console window.
const createNoWindow = 0x08000000

// hide starts the agent without a console window.
func hide(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}

func systemDirs() []string {
	dir, err := windows.GetSystemDirectory()
	if err != nil {
		return nil
	}
	return []string{dir}
}
