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
4. **Add room** in the viewer, as admin. The file goes to the Pi's SSD, behind the sign-in, and shows
   in the layer "Scanned rooms": switch it on, isolate, cut, attach documents.

**To build once** (after the site is online)
- [ ] Give each Blender object a permanent ID, so its documents survive a re-export
- [ ] API: admins upload, replace and remove a room (GLB); everyone signed in can load it. Included in
      the weekly backup. Uploads are 25 MB at most now, and Cloudflare stops them at 100 MB
- [ ] Viewer: the Add room screen, and load each room only when it's switched on, so phones stay fast
- [ ] Textures: the viewer has flat colours only, so rooms would look plainer than in Blender
- [ ] Try all of it with one room first

Room scans, photos and videos never go on GitHub.

## Later
- [ ] Live sensor readings from the dashboard
- [ ] Installable app, like the dashboard
- [ ] IFC import
- [ ] A screen for earlier versions of a link, note or file
