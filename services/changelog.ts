export type ReleaseChangeType = 'New' | 'Improved' | 'Fixed';

export interface ReleaseChangeItem {
  type: ReleaseChangeType;
  text: string;
}

export interface AppReleaseEntry {
  version: string;
  date: string;
  title: string;
  summary: string;
  changes: ReleaseChangeItem[];
}

export const LAST_SEEN_VERSION_KEY = 'wattson_last_seen_version';

export const APP_RELEASES: AppReleaseEntry[] = [
  {
    version: '1.3.0',
    date: 'Dec 2026',
    title: 'Responsive Desktop & Tablet Layout',
    summary: 'Optimized workspace layout for desktop and tablet displays with centered framing, modal polish, and refined chat navigation.',
    changes: [
      {
        type: 'New',
        text: 'Responsive desktop and tablet app framing that scales gracefully beyond mobile width with clean card styling.'
      },
      {
        type: 'Improved',
        text: 'Streamlined chat view by removing redundant schedule context headers for a cleaner message workspace.'
      },
      {
        type: 'Improved',
        text: 'Availability modal updated to a centered card sheet matching the rest of the application modals.'
      }
    ]
  },
  {
    version: '1.2.0',
    date: 'Dec 2026',
    title: 'Swipe Actions, Library Tiles & Version History',
    summary: 'Faster schedule editing right on your plan cards, a tile-based workout catalog, and full visibility into every app release.',
    changes: [
      {
        type: 'New',
        text: 'Swipe upcoming workouts left or right to remove or replace sessions cleanly without extra buttons.'
      },
      {
        type: 'New',
        text: 'Workout Library redesigned with category tiles—tap any category to reveal its sessions or search across workouts.'
      },
      {
        type: 'New',
        text: 'Added a Versions subpage in Profile settings plus an automatic update summary popup after app updates.'
      },
      {
        type: 'Improved',
        text: 'Swiping right to replace opens the Workout Library automatically filtered to your allowed training sports.'
      },
      {
        type: 'Fixed',
        text: 'Gym, run, swim, and mobility workouts are never suggested unless enabled in your Training Setup.'
      }
    ]
  },
  {
    version: '1.1.1',
    date: 'Nov 2026',
    title: 'Layout & Mobile Viewport Polish',
    summary: 'Cleaner home screen organization and reliable mobile keyboard behavior across iOS and Android browsers.',
    changes: [
      {
        type: 'Improved',
        text: 'Reorganized Home Training Plan and Recovery Advice cards for clearer daily scanning.'
      },
      {
        type: 'Improved',
        text: 'Maximized vertical screen real estate by tightening padding and removing unused space.'
      },
      {
        type: 'Fixed',
        text: 'Resolved iOS viewport scaling jumps when opening the chat keyboard and kept the navigation dock tucked away cleanly.'
      }
    ]
  },
  {
    version: '1.1.0',
    date: 'Oct 2026',
    title: 'Multi-Sport Engine & Cloud Sync',
    summary: 'Expanded coaching beyond single-sport cycling with cross-training disciplines and real-time account backup.',
    changes: [
      {
        type: 'New',
        text: 'Training Setup now supports Cycling, Triathlon, and Running alongside optional Strength, Swimming, and Core & Mobility.'
      },
      {
        type: 'New',
        text: 'Added Firebase account sign-in and cloud synchronization for your goals, schedules, settings, and chat history.'
      },
      {
        type: 'Improved',
        text: 'Enhanced Rider DNA phenotype analysis, Power Curve charts, and aerobic decoupling telemetry.'
      }
    ]
  },
  {
    version: '1.0.0',
    date: 'Sep 2026',
    title: 'Initial Release',
    summary: 'AI cycling performance coach connected directly to your Intervals.icu training calendar and power data.',
    changes: [
      {
        type: 'New',
        text: 'Two-way Intervals.icu integration for activities, CTL/ATL/TSB wellness metrics, and planned calendar events.'
      },
      {
        type: 'New',
        text: 'Adaptive weekly and daily training plans tailored to your methodology (Polarized, Pyramidal, Sweet Spot) and readiness.'
      },
      {
        type: 'New',
        text: 'Structured workout builder with interval targets and one-tap calendar upload.'
      }
    ]
  }
];

export const LATEST_RELEASE = APP_RELEASES[0];
export const APP_VERSION = LATEST_RELEASE.version;
