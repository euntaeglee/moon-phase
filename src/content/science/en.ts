/** Science of the Moon (PLAN §4) — English. Same shape as ko.ts */
import type { ScienceDict } from './ko'

export const en: ScienceDict = {
  menu: 'Moon science',
  title: 'The science of the Moon',
  close: 'Close',
  toNow: 'Back to now',
  nowBadge: 'Now',
  chapterOf: (i, n) => `${i} / ${n}`,
  prev: 'Previous',
  next: 'Next',
  chapters: {
    phases: {
      title: 'Why the Moon has phases',
      lead: 'The Moon makes no light of its own. One half is always sunlit — we just see that bright half from a changing angle.',
      body: [
        'When the Sun–Earth–Moon angle (elongation) is 0° it is new moon, 90° first quarter, 180° full, 270° last quarter.',
        'Left: the orbit seen from above the North Pole. Right: the Moon as seen from Earth. As it moves around the orbit, its shape changes with it.',
        "Earth's shadow has nothing to do with phases. It only touches the Moon during a lunar eclipse.",
      ],
      hint: 'One trip around the orbit',
    },
    months: {
      title: 'Synodic 29.5 days vs sidereal 27.3 days',
      lead: 'The Moon circles the stars in 27.3 days, but needs two more days to return to the same phase.',
      body: [
        'Meanwhile Earth has moved about 27° around the Sun, so the Moon has to travel that much further to line up with the Sun again.',
        '1/27.32 − 1/365.26 = 1/29.53 — the synodic month follows from the sidereal month and the year.',
      ],
      hint: 'Day by day',
      sidereal: 'Sidereal month 27.3 d — one lap against the stars',
      synodic: 'Synodic month 29.5 d — same phase',
      day: (d) => `Day ${d}`,
    },
    riseLater: {
      title: 'Moonrise comes ~50 minutes later each day',
      lead: 'The Moon moves about 13° east every day, so Earth has to turn a little further before it rises again.',
      body: [
        '360° ÷ 27.3 days ≈ 13.2° a day, and Earth turns 1° every 4 minutes → about 50 minutes on average.',
        'The real delay ranges from about 20 to over 70 minutes, depending on how steeply the Moon’s path meets the horizon. Around the autumn full moon it can rise at almost the same time for several nights.',
      ],
      hint: 'Moonrise at your location for the next 15 days',
      delay: (m) => `${m} min later each day on average`,
      none: 'No moonrise',
    },
    phaseRise: {
      title: 'Phase and rising time',
      lead: 'The shape tells you when it rises. The Moon rises about 4 minutes later than the Sun for every degree of elongation.',
      body: [
        'New moon rises and sets with the Sun, so we cannot see it. First quarter rises around noon and sets around midnight.',
        'Full moon rises at sunset and sets at sunrise. Last quarter rises around midnight and sets around noon.',
      ],
      hint: 'Through a full cycle of phases',
      rise: 'rises',
      set: 'sets',
      noon: 'Noon',
      midnight: 'Midnight',
    },
    libration: {
      title: 'Libration — why we see 59%',
      lead: 'The Moon keeps the same face toward Earth, yet over time we can see about 59% of its surface.',
      body: [
        'Its elliptical orbit changes its orbital speed, so it seems to rock side to side (longitude libration, up to ±7.9°). Its axis is tilted 6.7° to its orbit, so it also nods up and down (latitude libration, up to ±6.8°).',
        'The dots show the centre of the face turned toward us over the next 30 days. The Moon on this site rotates with exactly these values.',
      ],
      hint: '30-day track · large dot = now',
      lat: 'Lat',
      lon: 'Lon',
    },
    hemispheres: {
      title: 'Northern vs southern hemisphere',
      lead: 'At the same moment, the Moon over Seoul and over Sydney looks almost upside down.',
      body: [
        'In the southern hemisphere you face north to see the Moon. Near the equator a crescent lies on its back like a boat.',
        'All three show the real tilt at this very moment. Cities where the Moon is below the horizon are dimmed.',
      ],
      hint: 'Same moment, different skies',
      cities: { seoul: 'Seoul', singapore: 'Singapore', sydney: 'Sydney' },
      below: 'Below horizon',
      later: (d) => (d === 0 ? 'Now' : `+${d} d`),
    },
    earthshine: {
      title: 'Earthshine',
      lead: 'The faint glow on the dark part of a crescent is sunlight reflected off the Earth.',
      body: [
        'Seen from the Moon, Earth shows the opposite phase. When we see a thin crescent, an almost full Earth hangs in the lunar sky.',
        'Earth is 3.7 times wider than the Moon and more reflective, so it lights up the lunar night. Leonardo da Vinci was the first to explain it this way.',
      ],
      hint: 'Through a full cycle of phases',
      moonSees: 'Earth from the Moon',
      weSee: 'Moon from Earth',
    },
    perigee: {
      title: 'Perigee, apogee and supermoons',
      lead: 'The Moon’s orbit is an ellipse, so its distance varies between about 356,000 and 406,000 km.',
      body: [
        'At its closest (perigee) it looks about 14% wider and about 30% brighter than at its farthest (apogee).',
        'This site calls a full moon closer than 360,000 km a supermoon. With the naked eye the difference is hard to notice (see chapter 10).',
      ],
      hint: 'True proportions',
      perigee: 'Perigee',
      apogee: 'Apogee',
      now: 'Now',
      diff: (p) => `${p}% wider`,
    },
    eclipses: {
      title: 'Lunar and solar eclipses',
      lead: 'There is a new and a full moon every month, yet only a few eclipses a year.',
      body: [
        'The Moon’s orbit is tilted 5.1° to the ecliptic, so the Moon usually passes above or below the Sun–Earth line.',
        'Only when a new or full moon happens near a node, where the two paths cross, do we get an eclipse — so eclipses cluster in “eclipse seasons” about 173 days apart.',
      ],
      hint: 'Moon’s ecliptic latitude, next 12 months · dots = new/full',
      lunar: 'Lunar',
      solar: 'Solar',
      kinds: { penumbral: 'Penumbral', partial: 'Partial', total: 'Total', annular: 'Annular', hybrid: 'Hybrid' },
    },
    illusion: {
      title: 'The Moon illusion',
      lead: 'A Moon on the horizon looks huge, but its angular size is the same as overhead — actually about 1.5% smaller.',
      body: [
        'On the horizon it is one Earth radius farther away. Why it looks bigger is still debated — nearby buildings and trees to compare with, the sense that the sky is a flattened dome, and more.',
        'That is why this site draws the Moon 2.5× larger by default, with a “True size” toggle to see it as it really is.',
      ],
      hint: 'Measure the two moons',
      measure: 'Measure',
    },
  },
}
