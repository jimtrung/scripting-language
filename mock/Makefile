.PHONY: run build test tidy clean

run:
	go run ./cmd/mock

build:
	go build -o bin/mock ./cmd/mock

test:
	go test -v ./...

tidy:
	go mod tidy

clean:
	rm -rf bin
