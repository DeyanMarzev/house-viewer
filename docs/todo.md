# To do

## Now
- [ ] Put it online: [pi-setup.md](pi-setup.md)
- [ ] Encrypted backup copy to Google Drive (same guide)

## Scanned rooms
Real rooms, filmed and rebuilt in Blender, as a layer over the Revit model.

**For each room**
1. **Film** (a few minutes): walk round slowly, lights on, floor and ceiling in view, doors open and
   closed. Say which room it is.
2. **Rebuild in Blender:** the shell comes from the house model's dimensions; furniture and fittings
   are placed from the video. This is modelling guided by the video, not an automatic scan: in the
   first test, what was measured is good to about 1 to 6 cm, and the rest is estimated or guessed
   (each object is marked). Fine for looking and planning, not for ordering made-to-measure.
3. **Export** only what Revit doesn't have (furniture, fittings, curtains), named per object, at the
   house model's position.
4. **Import** as the layer "Scanned rooms", to switch on, isolate, cut and attach documents to.

**To build once**
- [ ] Give each Blender object a permanent ID, so its documents survive a re-export
- [ ] Importer for GLB files in `web/scripts/convert-models.mjs` (it reads only Revit JSON now)
- [ ] Textures: the viewer has flat colours only, so rooms would look plainer than in Blender
- [ ] Reduce detail so phones stay fast; load each room only when it's switched on
- [ ] Try all of it with one room first

Family may recognise private things in a filmed room. The videos and models stay off GitHub.

## Later
- [ ] Live sensor readings from the dashboard
- [ ] Installable app, like the dashboard
- [ ] IFC import
- [ ] A screen for earlier versions of a link, note or file
