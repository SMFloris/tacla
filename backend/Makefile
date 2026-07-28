.PHONY: run test build fmt

run:
	go run ./cmd/server

test:
	go test ./...

build:
	go build -buildvcs=false -o tacla-backend ./cmd/server
	go build -buildvcs=false -o tacla ./cmd/tacla

fmt:
	gofmt -w $$(find . -name '*.go')
