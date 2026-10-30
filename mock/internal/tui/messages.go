package tui

// genDoneMsg is emitted when a mock generation command completes.
type genDoneMsg struct {
	kind genKind
	err  error
}

// exportDoneMsg is emitted when a JSON export command completes.
type exportDoneMsg struct {
	err error
}
