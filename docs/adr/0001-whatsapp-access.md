# ADR 0001: How the service reads WhatsApp groups

Date: 2026-12-06. Status: accepted.

## Context

The service must read ~10 existing WhatsApp groups created by other people (parent groups, dozens of members), on a schedule, independently of the owner's own WhatsApp use, and mark messages as read. Manual chat export is not acceptable.

## Options considered

| Option                                                 | Verdict                                                                                                                                                                                                                     |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Meta WhatsApp Cloud API / Groups API (e.g. via Zernio) | Rejected: covers only groups the business number creates, max 8 participants, needs Official Business Account status.                                                                                                       |
| Android app reading WhatsApp notifications             | Compliant with WhatsApp rules, but depends on notifications being posted (may be suppressed while WhatsApp Desktop is active), text can be truncated, and it is event-driven rather than autonomous. Rejected by the owner. |
| WhatsApp Web automation in a browser                   | Against WhatsApp terms, fragile to UI changes. Rejected.                                                                                                                                                                    |
| OpenClaw                                               | Uses Baileys internally; adds a broad general-purpose agent and an always-on gateway. Rejected as unnecessary.                                                                                                              |
| **Own service using Baileys as a linked device**       | **Accepted.** Not an official API; the owner accepted the risk of account restrictions.                                                                                                                                     |

## Decision

Use Baileys as a linked device of the owner's personal account, strictly read-only (see SPEC §2.1). Only `src/wa/` may import Baileys; the wrapper exposes no sending methods; an automated test enforces both.

## Consequences

- Risk of account restriction is reduced, not eliminated.
- Re-linking via QR may occasionally be needed; the service notifies by email.
