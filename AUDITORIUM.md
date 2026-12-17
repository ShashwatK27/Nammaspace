# NammaSpace | Auditorium walkthrough v7

## Prebuilt Demo folder
Extract the entire ZIP. With Node.js 20+ installed, open Start-Auditorium.cmd in Windows or run `node start.mjs` from Demo. Open the local address printed in the terminal in Chrome or Edge. Keep the terminal open. No npm install is needed for the demo. Stop with Ctrl+C.

## Source patch
Only for the uploaded Nammaspace-feat-elevation-control revision. Make a backup or branch first. Merge the included viewer directory into the existing repository root, preserving the other files. This replaces whole files so compare any subsequent team edits before merging. The existing platform KSplat stays in place.

From the repository root run the following in Windows CMD.

    cd viewer
    npm ci
    npm test
    npm run dev -- --open "/?scene=platform"

If dependencies are already installed, skip npm ci. The original default remains Room 2. Select Auditorium in the top menu if necessary.

## Walkthrough
1. Select Objects and search for "stairs". Choose Wooden stage steps, press Navigate, click the scene and follow the arrows using WASD and the mouse. Esc frees the cursor.
2. Choose Centre stage to continue onto the stage. Walk across the centre marker, behind the four wedge monitors and around the rear riser. Walk into the riser to check blocking.
3. On the audience floor, walk close along the presenter display. Try the opening between the first two seating rows. Direct movement through a seat bank should stop. F enables Fly, which deliberately bypasses horizontal obstacles. Q or Ctrl descends to standing height. Reset returns to the starting position.
4. Check the left fire exit sign, side door and curtains visually in the scan. Left and right are from the audience looking toward the stage.

## Curtain walkthrough
In Walk mode, navigate to Side stage door · left. From centre stage, enter either opening between the three hanging panels on the left. Repeat on the right. Each of the six fabric panels blocks movement in Walk mode. The two wing markers remain selectable. Fly bypasses horizontal collision. The side door and outer walls remain limits. Wing edges and step heights are estimated from the scan.

## What changed
The 28 destinations include two aisle fire extinguishers, a possible third at the back of the stage, four door locations, three signs, the wooden steps, centre stage, rear riser, two curtain groups, four wedge monitors, two floor speakers, the presenter display, an AV unit and five seat landmarks. Positions are manually estimated from the rotated splat scan and screenshots. The rear stage cylinder has sparse scan evidence. The sign and door labels are for exploring the model only. They do not establish an evacuation route or confirm equipment availability.

Search for "extinguisher" in Objects. Select a result and press Navigate. A thin ivory ring, mint centre and small downward chevron mark the standing point on the floor. The chevron moves gently unless reduced motion is enabled. The blue direction arrows remain. On arrival, aim at the item to see its name. The object dot and selection halo are sized to fit the thinnest side of the object box. The crosshair tests a smaller oriented volume. It cannot guarantee occlusion against every unannotated splat. The side-door box was moved from the grey wall to the estimated wooden panel. Check alignment visually before presenting.

The 608,481-splat export is unscaled. This preview uses manual estimates of object outlines on a 0.005 scene-unit grid with a 0.006 player radius. Rotated footprints are rasterized once. Open locations do not get a second collision box. Six seat banks are traced separately with estimated gaps between them. The map still blocks unknown space, the stage edge and areas beyond the traced floor. The fixed approach points use A* and segment checks. Moving an annotation adds a conservative world-axis overlay and falls back to the original approach search. Floor contact, stairs and route markers share the approximate ground profile.

The preview is uncalibrated and unapproved. It is for virtual exploration only. The original metric validation remains required for calibrated exports. Do not use this map for real-world directions. If the scan changes, retrace and revalidate the map and POIs. A replacement KSplat under the same path and version cannot be detected by the configuration key.

## Editing this exact export
Change the corridor limits and landmarks in viewer/tools/platform-map.mjs. From viewer run `node tools/platform-map.mjs` to overwrite objects.json and navmap.json, then run `npm test`. The shared floor is in src/navigation/platformDisplay.js. To inspect the route report run

    npm run scene:validate -- --scene public/scenes/platform --scene-id platform --require-navigation --require-objects

The included demo is a build snapshot. Source edits appear via npm run dev. Rebuild with npm run build to refresh viewer/dist.
