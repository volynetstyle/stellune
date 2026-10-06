// Adds local altitude after vertex projection for ground clipping in the fragment stage.
#include <project_vertex>
localAltitude = (modelMatrix * vec4(position, 1.0)).y;
