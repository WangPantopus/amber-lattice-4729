# Pantopus Brand Identity — C / Curl (Waving Octopus)

This folder stores the original lossless assets from the **Pantopus C - Logo Kit** across all five official color combinations.

## Core Brand Family

| Logo | Role | Colors (Mark / Background) | Primary Use |
|---|---|---|---|
| **White on Red** (`01-White-on-Red/`) | Primary identity | `#FFFFFF` / `#F0323B` | App icons, light launch screens, favicons, App Store, Google Play, social profiles, advertising |
| **Red on White** (`02-Red-on-White/`) | Primary light | `#F0323B` / `#FFFFFF` | Light-mode website header, sign-in & registration, emails, documents, onboarding |
| **White on Black** (`05-White-on-Black/`) | Dark identity | `#FFFFFF` / `#000000` | Dark-mode website header, dark launch screens, dark sign-in & registration, dark surfaces, presentations |

## Official Secondary Assets

| Logo | Role | Colors (Mark / Background) | Use |
|---|---|---|---|
| **White on Blue** (`03-White-on-Blue/`) | Secondary identity | `#FFFFFF` / `#1555FF` | Selected campaigns, promotional artwork, blue surfaces |
| **Blue on White** (`04-Blue-on-White/`) | Secondary light | `#1555FF` / `#FFFFFF` | Business materials, partnerships, informational pages |

## Surface Mapping Across Devices

| Surface | Light mode | Dark mode |
|---|---|---|
| iPhone app icon | White on Red | White on Red |
| Android app icon | White on Red | White on Red |
| iPad & iPhone Duo app icon | White on Red | White on Red |
| App launch screen | White on Red | White on Black |
| Website header | Red on White | White on Black |
| Website favicon | White on Red | White on Red |
| Sign-in and registration | Red on White | White on Black |
| App Store & Google Play | White on Red | White on Red |
| Social media profile | White on Red | White on Red |

## Launch Screen Rule

Use the waving octopus alone, centered on a full-screen solid background (`#F0323B` in light mode, `#000000` in dark mode) — no text, no slogan, and no unnecessary loading animation.

## Relationship to the Product Interface

- **Pantopus Red (`#F0323B`)** owns brand identity, the logo, and distinctive brand moments. Use red sparingly inside the product UI so it never competes with errors or destructive actions.
- **Pantopus Blue (`#1555FF` / existing product sky palette)** continues to serve interactive controls, links, and product actions.
- **Black and white** anchor typography, surfaces, and dark mode.

## Where Platforms Consume These Assets

- **Web (`frontend/apps/web/`):**
  - `public/favicon.ico`, `public/favicon.svg`, `public/apple-touch-icon.png`, `public/icon-192.png`, `public/icon-512.png`, `public/manifest.webmanifest` (White on Red)
  - `public/brand/` (original horizontal SVGs, tile SVG, email headers)
  - `src/components/brand/PantopusMark.tsx` (`PantopusMark` & `PantopusLockup`)
  - `src/components/PantopusBadge.tsx` (sign-in & registration)
  - `src/app/api/og/_mark.ts` (social share cards)
- **iOS (`frontend/apps/ios/`):**
  - `Pantopus/Resources/Assets.xcassets/AppIcon.appiconset/` (White on Red)
  - `Pantopus/Resources/Assets.xcassets/LaunchBackground.colorset/` (Light `#F0323B`, Dark `#000000`)
  - `Pantopus/Resources/Assets.xcassets/PantopusLaunch.imageset/`, `PantopusMark.imageset/`, `PantopusMarkWhite.imageset/`, `PantopusLogo.imageset/`, `PantopusLogoWhite.imageset/`, `PantopusTile.imageset/`
  - `Pantopus/Resources/LaunchScreen.storyboard` + `project.yml` (`UILaunchStoryboardName: LaunchScreen`)
  - `Pantopus/App/PantopusApp.swift` (`SplashView`) & `Pantopus/Core/Design/Components/PantopusMark.swift`
- **Android (`frontend/apps/android/`):**
  - `app/src/main/res/mipmap-*/ic_launcher*.png`, `mipmap-anydpi-v26/`, `mipmap-anydpi-v33/`, `drawable/ic_launcher_background.xml` (White on Red in both light and dark)
  - `drawable/ic_notification.xml`, `drawable/pantopus_*.xml`, `drawable-night/pantopus_*.xml`
  - `values/pantopus_brand.xml` (Light launch `#F0323B`), `values-night/pantopus_brand.xml` (Dark launch `#000000`), `values/pantopus_launch.xml`, `values-v31/pantopus_launch.xml`
  - `AndroidManifest.xml`, `MainActivity.kt`, `ui/navigation/PantopusNavHost.kt` (`SplashScreen`), `ui/theme/PantopusMark.kt`
