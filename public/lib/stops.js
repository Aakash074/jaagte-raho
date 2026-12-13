// Which stop the NH plate, the spoken line and the alarm plate name. Pure.
// Once a check-in has named a stop, every surface of that check-in (re-ask, alarm, "nearest dhaba") keeps
// the SAME stop with its km counting down; it only moves on when the truck has actually reached it.

// The next stop ahead of km on the route (a stop within 0.5 km is treated as reached). Same as intent.js nextStop.
export function stopAhead(route, km) {
  if (!route) return null;
  const s = route.stops.find((x) => x.km > km + 0.5);
  return s ? { ...s, distanceKm: Math.max(1, Math.round(s.km - km)) } : null;
}

// held: the stop already named for this check-in (or null). Returns the stop to show now, km updated.
export function heldStopNow(held, route, km) {
  if (!held) return stopAhead(route, km);
  if (km < held.km) return { ...held, distanceKm: Math.max(1, Math.round(held.km - km)) }; // not reached yet: same stop
  return stopAhead(route, km); // reached it: the following stop
}

// The stop a check-in names: the first one he cannot reach before this check-in's ladder could end
// (leadKm = distance driven in the time to the SMS step). Otherwise, at demo speed, he would "pass" the
// named stop during the re-ask and the alarm would have to name a different one.
export function stopForCheckin(route, km, leadKm = 0) {
  if (!route) return null;
  const s = route.stops.find((x) => x.km > km + Math.max(0.5, leadKm)) || route.stops.find((x) => x.km > km + 0.5);
  return s ? { ...s, distanceKm: Math.max(1, Math.round(s.km - km)) } : null;
}
