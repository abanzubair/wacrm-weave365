import { ImageResponse } from "next/og";

// Brand favicon using the Weave 365 three-circle emblem matching
// `public/weave365-logo.png` (#0765ed, #ffaf00, #f32120).

export const runtime = "edge";
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#ffffff",
          borderRadius: 8,
        }}
      >
        <svg width="26" height="26" viewBox="0 0 64 64" fill="none">
          <circle cx="25" cy="24" r="20" fill="#0765ed" />
          <circle cx="43" cy="41" r="14.5" fill="#ffaf00" />
          <circle cx="14" cy="44" r="10.5" fill="#f32120" />
        </svg>
      </div>
    ),
    { ...size },
  );
}
