# Clipper2 regression inputs

Coordinates adapted from [clipper2-ts at 0e18d2b](https://github.com/countertype/clipper2-ts/tree/0e18d2b58a9236fabce835a4180dc49350a403d8/tests), distributed under the [Boost Software License 1.0](LICENSE). The TypeScript port is by Jeremy Tribby, based on Clipper2 by Angus Johnson

- `triangulation.test.ts` supplies the narrow neck, near-collinear and crossing inputs for issues 1055, 1056 and 1058
- `triangulation-stall.test.ts` supplies blocked bridges, self-touching contours and the spike at a local minimum
- `triangulation-coverage.test.ts` supplies the collinear bridge and the horizontal run

The first line holds the even-odd and nonzero reference areas. Each remaining line is one contour of xy pairs. For 1058 we use the original self-intersecting ring before union

Reference areas were computed independently. Split the plane into horizontal strips at every vertex and proper edge intersection. Within each strip the edges keep their order and the filled width is linear, so the midpoint width times the strip height gives its area. The calculation used rational coordinates for the intersections and widths, rounding each strip contribution to binary64 for summation
