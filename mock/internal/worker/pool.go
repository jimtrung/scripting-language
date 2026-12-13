package worker

import (
	"context"
	"sync"
)

// Controller provides safe pause, resume, and cancellation for a running mock session.
type Controller struct {
	mu       sync.Mutex
	paused   bool
	resumeCh chan struct{}
	cancel   context.CancelFunc
}

func NewController(cancel context.CancelFunc) *Controller {
	return &Controller{cancel: cancel}
}

func (c *Controller) Pause() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.paused {
		return false
	}
	c.paused = true
	c.resumeCh = make(chan struct{})
	return true
}

func (c *Controller) Resume() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.paused {
		return false
	}
	c.paused = false
	close(c.resumeCh)
	c.resumeCh = nil
	return true
}

func (c *Controller) Cancel() {
	c.Resume()
	if c.cancel != nil {
		c.cancel()
	}
}

func (c *Controller) IsPaused() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.paused
}

// WaitIfPaused blocks while paused, returning immediately on resume or ctx cancellation.
func (c *Controller) WaitIfPaused(ctx context.Context) error {
	if c == nil {
		return ctx.Err()
	}
	c.mu.Lock()
	if !c.paused {
		c.mu.Unlock()
		return ctx.Err()
	}
	ch := c.resumeCh
	c.mu.Unlock()

	select {
	case <-ch:
		return ctx.Err()
	case <-ctx.Done():
		return ctx.Err()
	}
}

// RunConcurrent executes count indexed tasks using at most maxConcurrency goroutines,
// respecting pause/resume and context cancellation.
func RunConcurrent(
	ctx context.Context,
	ctrl *Controller,
	maxConcurrency int,
	count int,
	onConcurrency func(delta int),
	fn func(ctx context.Context, idx int) error,
) error {
	if count <= 0 {
		return nil
	}
	if maxConcurrency < 1 {
		maxConcurrency = 1
	}
	if maxConcurrency > count {
		maxConcurrency = count
	}

	sem := make(chan struct{}, maxConcurrency)
	var wg sync.WaitGroup

	for i := 0; i < count; i++ {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			break
		}
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			break
		}
		if ctx.Err() != nil {
			<-sem
			break
		}

		idx := i
		wg.Add(1)
		if onConcurrency != nil {
			onConcurrency(1)
		}
		go func() {
			defer func() {
				if onConcurrency != nil {
					onConcurrency(-1)
				}
				<-sem
				wg.Done()
			}()
			if err := ctrl.WaitIfPaused(ctx); err != nil {
				return
			}
			_ = fn(ctx, idx)
		}()
	}

	wg.Wait()
	return ctx.Err()
}
