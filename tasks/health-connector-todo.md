# health-connector checklist

Details and acceptance criteria: [health-connector-plan.md](health-connector-plan.md)

## Phase 1: Prove access

- [x] T1: Project setup
- [x] T2: Sign in to Google Health
- [x] **Checkpoint A: real account** (the "In production" check moved to Checkpoint D)

## Phase 2: Device status in Claude

- [x] T3: Database and consent
- [x] T4: MCP shell with `get_connection_status`
- [x] T5: Google Health client and `cli devices`
- [x] T6: Consent gate and `get_device_status`
- [x] **Checkpoint B: Claude sees the device**

## Phase 3: Activity

- [x] T7: Sync daily steps
- [x] T8: Cached reads
- [x] T9: Add active minutes
- [x] T10: `get_activity_summary`
- [x] **Checkpoint C: real activity data**

## Phase 4: Sleep and cleanup

- [x] T11: Sync sleep
- [x] T12: `get_sleep_summary`
- [x] T13: Disconnect Google
- [x] T14: Delete all local data
- [x] T15: Final checks and setup guide
- [ ] **Checkpoint D: module complete**
