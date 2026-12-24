# health-connector checklist

Details and acceptance criteria: [plan.md](plan.md)

## Phase 1: Prove access

- [x] T1: Project setup
- [x] T2: Sign in to Google Health
- [ ] **Checkpoint A: real account** (sign-in and refresh work; the "In production" check is still open)

## Phase 2: Device status in Claude

- [x] T3: Database and consent
- [x] T4: MCP shell with `get_connection_status`
- [x] T5: Google Health client and `cli devices`
- [x] T6: Consent gate and `get_device_status`
- [ ] **Checkpoint B: Claude sees the device**

## Phase 3: Activity

- [ ] T7: Sync daily steps
- [ ] T8: Cached reads
- [ ] T9: Add active minutes
- [ ] T10: `get_activity_summary`
- [ ] **Checkpoint C: real activity data**

## Phase 4: Sleep and cleanup

- [ ] T11: Sync sleep
- [ ] T12: `get_sleep_summary`
- [ ] T13: Disconnect Google
- [ ] T14: Delete all local data
- [ ] T15: Final checks and setup guide
- [ ] **Checkpoint D: module complete**
