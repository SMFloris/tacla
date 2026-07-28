package main

import (
	"context"
	"os"

	"github.com/tacla/backend/internal/admincli"
)

func main() {
	os.Exit(admincli.Run(context.Background(), os.Args[1:], os.Stdin, os.Stdout, os.Stderr, os.Getenv))
}
