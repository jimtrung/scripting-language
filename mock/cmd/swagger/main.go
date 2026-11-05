package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/jimtrung/music-streaming-mock-data/internal/swagger"
)

func main() {
	port := flag.Int("port", 8088, "Port to serve Swagger UI documentation")
	openBrowser := flag.Bool("open", true, "Automatically open Swagger UI in default web browser")
	flag.Parse()

	server := swagger.NewServer(*port)
	url := fmt.Sprintf("http://localhost:%d/docs/", *port)

	if *openBrowser {
		go func() {
			_ = swagger.OpenBrowser(url)
		}()
	}

	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sigChan
		fmt.Println("\nStopping Swagger documentation server...")
		os.Exit(0)
	}()

	if err := server.Start(); err != nil {
		log.Fatalf("Failed to run Swagger server: %v", err)
	}
}

