# Navigation package

Read `../README.md` for the current quick start, bridge integration, coordinate conventions and pending room2 work. The old integration proposal has been superseded by the included viewer bridge.

`examples/synthetic-floorplan.json` and the original `run-demo.mjs` are metric synthetic fixtures. `run-bridge-demo.mjs` demonstrates explicit uncalibrated scene units. Neither is a map of room2.

Compile a reviewed scene-unit floorplan with:

```powershell
node navigation/tools/build-map.mjs my-floorplan.json my-navmap.json --scene-units
```

Real maps still require `verification.approved`, reviewer and alignmentReference. Only set those after reviewing actual geometry and alignment. Synthetic fixtures require explicit opt-in when loading and must stay separate from real scenes.
