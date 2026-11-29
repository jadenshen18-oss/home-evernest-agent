# Camera and help scripts

Copies of the two scripts that feed the Home EverNest Agent dashboard. The copies
that actually run live in `C:\Users\qiaos\VLM`, next to the room pictures they write.

- `human_detect_analyze.py`: receives camera frames from the board, asks Qwen
  (on the local FastFlowLM server) whether the person is in pain or has fallen,
  saves the frame as `livingroom.jpg`, and sends alerts and each verdict to the dashboard.
- `help_detect_alert.py`: listens to the board for the "help" keyword and sends an
  urgent help alert to the dashboard.

The phone number in the alert messages is replaced with `XXXXXXXXXX` here.
