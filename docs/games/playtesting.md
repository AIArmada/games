# Designing and testing one complete round

Use this with the [capability map](platform-capabilities.md) and [submission checklist](submission.md). A quiet puzzle and a fast race should feel different. Pick the details that make the player's next decision easier to understand or more satisfying to execute.

## Write the brief

Describe who is playing, where they play, how long a round takes and what they hope to master. State the main choice in everyday language. Sketch the first safe attempt, a harder variation and a final decision. Explain how a player recognizes a mistake and what they can do differently on the next attempt. Choose the simplest modes and controls that deliver that experience.

Name one signature moment and draw the frame immediately before it, at contact and during recovery. Plan what stays still, what moves, which sound marks the event and when the player can act again. For example, a glider entering a rising current could bend the grass ahead, lift one wing at entry and leave a short ribbon behind. With sound muted and camera motion reduced, the grass and wing still show the direction of lift.

## Build one playable round

1. Start with a small playable space. Tune the central action with the real controls. Try short taps, held input, a release near a boundary and a quick reversal. Confirm the player can recover from a poor choice.
2. Give the scene a recognizable silhouette, a consistent scale and a limited set of materials. Reserve the strongest contrast for the next decision. Check a phone-sized screenshot without the tutorial. The goal and the most important hazard should still be identifiable.
3. Align animation, sound and the simulation event. A landing shadow should meet the ground when contact occurs. Reveal success immediately, let celebration continue during the next action and make repeated cues tolerable. Test muted play, reduced motion and the busiest frame.
4. Play from cold start to a result and then replay. Interrupt once with backgrounding, resize or a connection failure where applicable. Check that loading extra detail cannot change collisions, scoring or the next available action.
5. Check the lowest graphics setting at full gameplay speed. Confirm that HUD text, touch targets, obstacle edges and camera framing survive quality changes. Compare the same seed and inputs across quality levels.

## Observe and revise

Let a fresh player try the round without coaching. Ask what they expect to happen before their first important choice. Observe where they hesitate, whether they can explain a loss, what they change on retry and whether they choose to play again. Ask which moment they would keep and which felt unfair. Avoid collecting identities, recording people or adding telemetry.

Record a short anonymous observation in the game guide or PR. Include the build, device, input, first action, point of confusion, change made and what happened when the same situation was tried again. If no one has played, mark human review pending. Keep browser test results separate from these observations.

| Situation | Evidence to inspect | Possible revision |
|---|---|---|
| A turn looks safe until the last instant | Camera view at maximum speed and low quality | Move the warning into view sooner or soften camera lag |
| Players tap twice after a correct answer | Time between input and visible acknowledgement | Show the selection immediately and shorten the transition |
| A loss feels random | Input trace and frame just before failure | Align the hit area with the visible boundary and clarify the cue |
| A second round feels identical | Choice made on the first and second attempts | Offer a different route or a repeatable skill challenge |
