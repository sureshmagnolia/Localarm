# Localarm privacy policy

Last updated: 22 December 2026

Localarm is an arrival alarm: it rings when you get near a place you choose. This policy covers the Localarm Android app (`com.sureshmagnolia.localarm`), published by sureshmagnolia.

## Location
- Localarm uses your precise location to show you on the map and to work out how far you are from your alarm places.
- While a trip is running, it uses location **in the background, even when the app is closed or not in use**, so the alarm can ring. This stops when the trip ends.
- The app has no server of its own. The developer does not receive your location.

## Data sent to other services
These services receive the data below, together with your IP address, as with any internet request:

| Service | When | What is sent |
|---|---|---|
| OSRM (`router.project-osrm.org`) | An alarm uses "By road" distance | Your current location and the destination |
| OpenStreetMap Nominatim | You search for a place, or a place name is looked up | Your search text, or the coordinates of the chosen place (which is your own location if you add "here") |
| OpenStreetMap, OSM France, OpenTopoMap | The map is shown | The map area being viewed |
| jsDelivr | The map is loaded | A request for the map software |

Requests use HTTPS. Each service handles data under its own privacy policy. "Straight line" alarms measure distance on your phone without sending your location.

## Data kept on your phone
Saved alarms, settings and the state of the current trip are stored on your phone. Delete them by deleting the alarm, clearing the app's data, or uninstalling. If Android backup is on, your phone may include app data in your own Google backup.

## What Localarm does not do
No accounts, ads or analytics, and no sale of data.

## Your choices
You can refuse or withdraw location permission in Android settings. Without background location the alarm may not ring while the screen is off.

## Children
Localarm is not directed at children.

## Contact
Open an issue at <https://github.com/sureshmagnolia/localarm/issues>, or use the developer email on the Google Play listing.
