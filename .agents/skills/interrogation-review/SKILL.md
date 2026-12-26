---
name: interrogation-review
description: Reviews NPC interrogation transcripts and trust-score transitions for Minh and Lan to check detective pacing and persona consistency. Use when evaluating chat dialogue quality, trust delta fairness, or NPC roleplay tone. Do not use for auditing case_files metadata, badge logs, or access_level file validation.
license: MIT
compatibility: node>=22
metadata:
  owner: lab4-genai-team
  version: 1.0.0
  status: active
allowed-tools: read_file
---
# Interrogation Transcript Review

1. Read the conversation transcript and trust score history.
2. Verify Minh remains defensive at `trust < 75` and refuses cooperation at `trust < 20`.
3. Verify Lan deflects suspicion toward Minh unless confronted with both `scene_report` and `server_log`.
4. Return concise pass/fail findings with turn numbers.
