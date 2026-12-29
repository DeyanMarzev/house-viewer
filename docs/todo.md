# To do

## Now
- [ ] Put it online: [pi-setup.md](pi-setup.md)
- [ ] Encrypted backup copy to Google Drive (same guide)

## Next
- [x] Fix the toilets: a scanned bathroom hides the model's own toilet
- [ ] Fix the main 3D model
- [x] Fix navigation and selection: Furniture button, Select mode, folding list

## Scanned rooms
Real rooms, filmed and rebuilt in Blender, as a layer over the Revit model.

**For each room**
1. **Film** (a few minutes): walk round slowly, lights on, floor and ceiling in view, doors open and
   closed. Say which room it is.
2. **Rebuild in Blender:** the shell comes from the house model's dimensions; furniture and fittings
   are placed from the video. This is modelling guided by the video, not an automatic scan: in the
   first test, what was measured is good to about 1 to 6 cm, and the rest is estimated or guessed
   (each object is marked). Fine for looking and planning, not for ordering made-to-measure.
3. **Export** what Revit doesn't have (furniture, fittings, curtains) as a `.glb`:
   `blender -b ROOM.blend -P tools/export_room.py -- ROOM.json ROOM.glb`. The top of that script
   explains `ROOM.json`, which stays with the `.blend`. The script lines the room up by its Revit
   walls and gives every object a permanent ID, so documents survive a new export.
4. **Add room** in the viewer, as admin: Browse, Objects, Manage rooms. The file goes to the Pi's
   SSD, behind the sign-in, and into the weekly backup. Adding the same room again replaces it;
   the last five versions are kept, and an admin can go back to one or put back a removed room.

**Later**
- [ ] Real floor and wall finishes: only objects are exported, so walls and floors keep Revit's colours

Room scans, photos and videos never go on GitHub.

## Walking
- [ ] Doors open away from you for now: set the real swing per door, if wanted
- [ ] Paint colour per room (one colour everywhere for now: `paint` in `models/model.config.json`)
- [ ] Real materials: brick, floorboards, tiles
- [ ] Contact shadows under scanned furniture (the daylight is worked out for the house alone)

## Later
- [ ] Live sensor readings from the dashboard
- [ ] Installable app, like the dashboard
- [ ] IFC import
- [ ] A screen for earlier versions of a link, note or file
