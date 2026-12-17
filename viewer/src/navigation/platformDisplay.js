// Shared scan-space fit for ground contact, fly descent and route markers.
// u points toward the stage, v runs across the front of the seating.
export const stairLeft = -.47, stairRight = -.375;
const c=Math.cos(.35), s=Math.sin(.35);
function rise(u, edge) {
  // Round the step over a short distance to avoid a camera jump at the riser.
  const t=Math.min(1,Math.max(0,(u-edge+.012)/.024));
  return t*t*(3-2*t);
}
function floor(x,z) {
  const u=c*x-s*z, lateral=s*x+c*z;
  const v=Math.max(-.5,Math.min(.42,lateral));
  const ground=-.167-.038*v+.095*Math.min(.8,Math.max(0,-u-.05));
  // Tread fronts at u=.12 and .15, upper landing at .185.
  const fraction = v>=stairLeft && v<=stairRight
    ? (rise(u,.12)+rise(u,.15)+rise(u,.185))/3
    : rise(u,.128);
  // The side door is recessed below the wooden wing. Keep the same
  // continuous contact surface for the player, arrows and fly landing.
  const descent = u>.355 && u<.475
    ? .014*(rise(-lateral,.5)+rise(-lateral,.527)+rise(-lateral,.554)) : 0;
  return ground + .046*fraction - descent;
}
export const platformDisplay = {
  floor, arrowSpacing:.036, arrowLength:.028, arrowWidth:.023,
  destinationRadius:.017, compactDestination:true
};
