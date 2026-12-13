package dataset

import (
	"testing"
)

func TestDatasetCreationReuseAndProfileIsolation(t *testing.T) {
	mgr, err := NewManager(t.TempDir(), "http://localhost:3000", "development")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	// 1. Predefined profiles exist independently
	list := mgr.List()
	if len(list) != 3 {
		t.Fatalf("expected 3 predefined profiles, got %d", len(list))
	}

	// 2. Populate Small and mark Ready
	small, err := mgr.Get("small")
	if err != nil {
		t.Fatalf("Get(small): %v", err)
	}
	small.Users = []UserRef{{ID: "u-small-1", Username: "small_user"}}
	small.Status = StatusReady
	if err := mgr.Save(small, true); err != nil {
		t.Fatalf("Save(small): %v", err)
	}

	// 3. Re-selecting Small reuses it without duplicating
	reused, ready, err := mgr.SelectOrReuse("small")
	if err != nil || !ready || len(reused.Users) != 1 {
		t.Fatalf("expected reuse of small with 1 user, got ready=%v users=%d err=%v", ready, len(reused.Users), err)
	}

	// 4. Create independent Custom dataset & populate
	custom, err := mgr.CreateCustom("qa-custom", "isolated", Config{Users: 2, Artists: 1, Tracks: 2})
	if err != nil {
		t.Fatalf("CreateCustom: %v", err)
	}
	custom.Users = []UserRef{{ID: "u-custom-1", Username: "custom_1"}, {ID: "u-custom-2", Username: "custom_2"}}
	custom.Status = StatusReady
	_ = mgr.Save(custom, true)

	// 5. Switch back to Small -> must NOT be combined with Custom
	smallAgain, ready, err := mgr.SelectOrReuse("small")
	if err != nil || !ready || len(smallAgain.Users) != 1 || smallAgain.Users[0].ID != "u-small-1" {
		t.Fatalf("small dataset polluted after switching: %+v", smallAgain.Users)
	}
}
