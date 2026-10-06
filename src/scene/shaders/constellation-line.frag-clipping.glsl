// Applies renderer clipping planes and hides constellation segments below the landscape.
#include <clipping_planes_fragment>
if (landscapeClip > 0.5 && localAltitude < 0.0) discard;
