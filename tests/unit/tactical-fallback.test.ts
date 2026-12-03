import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateFallbackTacticalLineup } from '../../src/lib/sports-api/tactical-lineup-fallback.ts';
import { transformEspnMatchDetail, type DomainLineupPlayer, type EspnMatchSummaryResponse } from '../../src/lib/sports-api/types.ts';
import { calculateVerticalPitchCoordinates } from '../../src/app/(main)/temporada/partidos/[id]/tactical-vertical-math.ts';

describe('Tactical Lineup Fallback Generator', () => {
  it('generates 11 coordinate nodes matching formation for 4-2-3-1', () => {
    const mockStarters: DomainLineupPlayer[] = [
      { id: '1', name: 'Portero', shortName: 'Portero', jersey: 1, position: 'goalkeeper', positionLabel: 'Portero', formationPlace: 1, isStarter: true, photoUrl: '' },
      { id: '2', name: 'Defensa 1', shortName: 'Def 1', jersey: 2, position: 'defender', positionLabel: 'Defensa', subposition: 'LI', formationPlace: 2, isStarter: true, photoUrl: '' },
      { id: '3', name: 'Defensa 2', shortName: 'Def 2', jersey: 3, position: 'defender', positionLabel: 'Defensa', subposition: 'DFC', formationPlace: 3, isStarter: true, photoUrl: '' },
      { id: '4', name: 'Defensa 3', shortName: 'Def 3', jersey: 4, position: 'defender', positionLabel: 'Defensa', subposition: 'DFC', formationPlace: 4, isStarter: true, photoUrl: '' },
      { id: '5', name: 'Defensa 4', shortName: 'Def 4', jersey: 5, position: 'defender', positionLabel: 'Defensa', subposition: 'LD', formationPlace: 5, isStarter: true, photoUrl: '' },
      { id: '6', name: 'Medio 1', shortName: 'Med 1', jersey: 6, position: 'midfielder', positionLabel: 'Medio', formationPlace: 6, isStarter: true, photoUrl: '' },
      { id: '7', name: 'Medio 2', shortName: 'Med 2', jersey: 7, position: 'midfielder', positionLabel: 'Medio', formationPlace: 7, isStarter: true, photoUrl: '' },
      { id: '8', name: 'Medio 3', shortName: 'Med 3', jersey: 8, position: 'midfielder', positionLabel: 'Medio', formationPlace: 8, isStarter: true, photoUrl: '' },
      { id: '9', name: 'Medio 4', shortName: 'Med 4', jersey: 9, position: 'midfielder', positionLabel: 'Medio', formationPlace: 9, isStarter: true, photoUrl: '' },
      { id: '10', name: 'Medio 5', shortName: 'Med 5', jersey: 10, position: 'midfielder', positionLabel: 'Medio', formationPlace: 10, isStarter: true, photoUrl: '' },
      { id: '11', name: 'Delantero', shortName: 'Del', jersey: 11, position: 'forward', positionLabel: 'Delantero', formationPlace: 11, isStarter: true, photoUrl: '' },
    ];

    const tactical = generateFallbackTacticalLineup(mockStarters, '4-2-3-1', true);
    assert.ok(tactical);
    assert.equal(tactical.starters.length, 11);
    assert.equal(tactical.formation, '4-2-3-1');
    assert.equal(tactical.starters[0].name, 'Portero');
    assert.equal(tactical.starters[0].y, 0.1); // Goalkeeper
    assert.equal(tactical.starters[10].name, 'Delantero');
    assert.equal(tactical.starters[10].y, 0.88); // Striker

    // Left-back maps to screen left (< 50), right-back to screen right (> 50)
    const lb = calculateVerticalPitchCoordinates(tactical.starters[1].x, tactical.starters[1].y);
    const rb = calculateVerticalPitchCoordinates(tactical.starters[4].x, tactical.starters[4].y);
    assert.ok(lb.pitchX < 35, `Expected LB on screen left, got ${lb.pitchX}`);
    assert.ok(rb.pitchX > 65, `Expected RB on screen right, got ${rb.pitchX}`);
  });

  it('orders ESPN 5-3-2 CM/CF players in their true lines and spreads 5-back cleanly', () => {
    const espnPayload: EspnMatchSummaryResponse = {
      header: {
        id: '401936402',
        league: { id: '3951', name: 'Spanish Copa del Rey' },
        competitions: [
          {
            id: '401936402',
            date: '2026-12-02T19:00Z',
            status: { type: { state: 'post', description: 'Full Time' } },
            competitors: [
              { id: '11487', homeAway: 'home', score: '0', team: { id: '11487', displayName: 'CD Sabadell' } },
              { id: '3788', homeAway: 'away', score: '2', team: { id: '3788', displayName: 'Sporting Gijón' } },
            ],
          },
        ],
      },
      rosters: [
        {
          team: { id: '3788', displayName: 'Sporting Gijón' },
          formation: '5-3-2',
          roster: [
            { starter: true, jersey: '13', formationPlace: '1', athlete: { id: '1', displayName: 'Egoitz Arana' }, position: { name: 'Goalkeeper', abbreviation: 'G' } },
            { starter: true, jersey: '15', formationPlace: '5', athlete: { id: '2', displayName: 'Pablo Vázquez' }, position: { name: 'Center Defender', abbreviation: 'CD' } },
            { starter: true, jersey: '5', formationPlace: '4', athlete: { id: '3', displayName: 'Diego Sánchez' }, position: { name: 'Center Left Defender', abbreviation: 'CD-L' } },
            { starter: true, jersey: '4', formationPlace: '6', athlete: { id: '4', displayName: 'Emanuel Gularte' }, position: { name: 'Center Right Defender', abbreviation: 'CD-R' } },
            { starter: true, jersey: '7', formationPlace: '3', athlete: { id: '5', displayName: 'Gaspar Campos' }, position: { name: 'Left Back', abbreviation: 'LB' } },
            { starter: true, jersey: '2', formationPlace: '2', athlete: { id: '6', displayName: 'Guille Rosas' }, position: { name: 'Right Back', abbreviation: 'RB' } },
            { starter: true, jersey: '22', formationPlace: '8', athlete: { id: '7', displayName: 'Hugo Guillamón' }, position: { name: 'Center Midfielder', abbreviation: 'CM' } },
            { starter: true, jersey: '27', formationPlace: '11', athlete: { id: '8', displayName: 'Enol Prendes' }, position: { name: 'Center Left Midfielder', abbreviation: 'CM-L' } },
            { starter: true, jersey: '21', formationPlace: '7', athlete: { id: '9', displayName: 'Mamadou Loum' }, position: { name: 'Center Right Midfielder', abbreviation: 'CM-R' } },
            { starter: true, jersey: '34', formationPlace: '9', athlete: { id: '10', displayName: 'Mata' }, position: { name: 'Center Left Forward', abbreviation: 'CF-L' } },
            { starter: true, jersey: '16', formationPlace: '10', athlete: { id: '11', displayName: 'Alejo Sarco' }, position: { name: 'Center Right Forward', abbreviation: 'CF-R' } },
          ],
        },
      ],
    };

    const detail = transformEspnMatchDetail(espnPayload, null);
    assert.ok(detail?.awayLineup);
    const tactical = generateFallbackTacticalLineup(detail.awayLineup.starters, detail.awayLineup.formation, true);
    assert.ok(tactical);

    const byName = new Map(tactical.starters.map((s) => [s.name, s]));
    // Defenders on back row (y = 0.29), left-to-right: Campos, Sánchez, Vázquez, Gularte, Rosas
    assert.equal(byName.get('Gaspar Campos')?.y, 0.29);
    assert.equal(byName.get('Guille Rosas')?.y, 0.29);
    assert.equal(byName.get('Emanuel Gularte')?.y, 0.29);
    assert.ok((byName.get('Gaspar Campos')?.x ?? 0) > (byName.get('Diego Sánchez')?.x ?? 1));
    assert.ok((byName.get('Emanuel Gularte')?.x ?? 0) > (byName.get('Guille Rosas')?.x ?? 1));
    assert.equal(byName.get('Gaspar Campos')?.x, 0.96);
    assert.equal(byName.get('Guille Rosas')?.x, 0.04);

    // Midfielders on middle row (y ~ 0.58): Prendes, Guillamón, Loum
    assert.ok(Math.abs((byName.get('Enol Prendes')?.y ?? 0) - 0.58) < 0.001);
    assert.ok(Math.abs((byName.get('Hugo Guillamón')?.y ?? 0) - 0.58) < 0.001);
    assert.ok(Math.abs((byName.get('Mamadou Loum')?.y ?? 0) - 0.58) < 0.001);
    assert.ok((byName.get('Enol Prendes')?.x ?? 0) > (byName.get('Hugo Guillamón')?.x ?? 1));
    assert.ok((byName.get('Hugo Guillamón')?.x ?? 0) > (byName.get('Mamadou Loum')?.x ?? 1));

    // Forwards on top row (y = 0.88): Mata, Sarco seated centrally (0.68 and 0.32, not wide 0.88/0.12)
    assert.equal(byName.get('Mata')?.y, 0.88);
    assert.equal(byName.get('Alejo Sarco')?.y, 0.88);
    assert.equal(byName.get('Mata')?.x, 0.68);
    assert.equal(byName.get('Alejo Sarco')?.x, 0.32);
  });

  it('rescues legacy cached starters with inverted positions into their true tactical rows', () => {
    const legacyOutOfOrder: DomainLineupPlayer[] = [
      { id: '1', name: 'Arana', shortName: 'Arana', jersey: 13, position: 'goalkeeper', positionLabel: 'Portero', subposition: 'POR', formationPlace: 1, isStarter: true, photoUrl: '' },
      { id: '2', name: 'Campos', shortName: 'Campos', jersey: 7, position: 'defender', positionLabel: 'Defensa', subposition: 'LI', formationPlace: 3, isStarter: true, photoUrl: '' },
      { id: '3', name: 'Mata', shortName: 'Mata', jersey: 34, position: 'forward', positionLabel: 'Delantero', subposition: 'DFC', formationPlace: 9, isStarter: true, photoUrl: '' },
      { id: '4', name: 'Prendes', shortName: 'Prendes', jersey: 27, position: 'midfielder', positionLabel: 'Medio', subposition: 'DFC', formationPlace: 11, isStarter: true, photoUrl: '' },
      { id: '5', name: 'Vázquez', shortName: 'Vázquez', jersey: 15, position: 'defender', positionLabel: 'Defensa', subposition: 'DFC', formationPlace: 5, isStarter: true, photoUrl: '' },
      { id: '6', name: 'Sánchez', shortName: 'Sánchez', jersey: 5, position: 'defender', positionLabel: 'Defensa', subposition: 'DFC', formationPlace: 4, isStarter: true, photoUrl: '' },
      { id: '7', name: 'Guillamón', shortName: 'Guillamón', jersey: 22, position: 'midfielder', positionLabel: 'Medio', subposition: 'MC', formationPlace: 8, isStarter: true, photoUrl: '' },
      { id: '8', name: 'Gularte', shortName: 'Gularte', jersey: 4, position: 'defender', positionLabel: 'Defensa', subposition: 'DFC', formationPlace: 6, isStarter: true, photoUrl: '' },
      { id: '9', name: 'Loum', shortName: 'Loum', jersey: 21, position: 'midfielder', positionLabel: 'Medio', subposition: 'MC', formationPlace: 7, isStarter: true, photoUrl: '' },
      { id: '10', name: 'Sarco', shortName: 'Sarco', jersey: 16, position: 'forward', positionLabel: 'Delantero', subposition: 'DC', formationPlace: 10, isStarter: true, photoUrl: '' },
      { id: '11', name: 'Rosas', shortName: 'Rosas', jersey: 2, position: 'defender', positionLabel: 'Defensa', subposition: 'LD', formationPlace: 2, isStarter: true, photoUrl: '' },
    ];

    const tactical = generateFallbackTacticalLineup(legacyOutOfOrder, '5-3-2', true);
    assert.ok(tactical);
    const byName = new Map(tactical.starters.map((s) => [s.name, s]));
    assert.equal(byName.get('Mata')?.y, 0.88);
    assert.equal(byName.get('Sarco')?.y, 0.88);
    assert.equal(byName.get('Rosas')?.y, 0.29);
    assert.equal(byName.get('Gularte')?.y, 0.29);
  });

  it('returns null if starters is empty or less than 7 players', () => {
    assert.equal(generateFallbackTacticalLineup([], '4-4-2', false), null);
  });
});
