import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  arGiltigtOrgNummer,
  arGiltigtPersonnummer,
  avrundaTillOre,
  beräknaFaktura,
  beräknaSummering,
  jobbPrisunderlag,
  jobSchema,
  kronorTillOre,
  offertPrisunderlag,
  offertSchema,
  radBelopp,
} from "./job-schema";

// Alla förväntade belopp är kontrollräknade för hand – räkna inte fram dem
// med samma formel som koden, då testar testet bara sig självt.

/** Ett jobb som det ser ut efter validering, med standardvärden ifyllda. */
function jobb(data: z.input<typeof jobSchema>) {
  return jobSchema.parse(data);
}

const artikel = (pris: number, antal: number, inkopspris = 0) => ({
  namn: "Artikel",
  pris,
  antal,
  inkopspris,
});
const arbete = (timmar: number) => ({ datum: "2026-11-03", timmar });
const resa = (stracka: number) => ({ datum: "2026-11-03", stracka });

/** exkl. moms + moms − ROT + öresutjämning ska alltid bli exakt att betala. */
function gårJämntUpp(f: ReturnType<typeof beräknaFaktura>) {
  const summa = avrundaTillOre(
    f.exklMoms + f.moms - f.rotAvdrag + f.oresutjamning,
  );
  expect(summa).toBe(f.attBetala);
  const raderna = avrundaTillOre(f.rader.reduce((s, r) => s + r.belopp, 0));
  if (f.rader.length > 0) expect(raderna).toBe(f.exklMoms);
}

describe("avrundaTillOre", () => {
  it("avrundar halva ören uppåt trots flyttalsbrus", () => {
    // 1,005 lagras som 1,00499999… – Math.round(100,4999…) skulle ge 1,00
    expect(avrundaTillOre(1.005)).toBe(1.01);
    expect(avrundaTillOre(2.675)).toBe(2.68);
    expect(avrundaTillOre(0.125)).toBe(0.13);
  });

  it("avrundar negativa belopp bort från noll", () => {
    expect(avrundaTillOre(-1.005)).toBe(-1.01);
    expect(avrundaTillOre(-0.125)).toBe(-0.13);
  });

  it("ger aldrig minus noll", () => {
    expect(Object.is(avrundaTillOre(-0.004), 0)).toBe(true);
    expect(Object.is(avrundaTillOre(-0), 0)).toBe(true);
  });

  it("tar bort flyttalsbrus i summor", () => {
    expect(avrundaTillOre(0.1 + 0.2)).toBe(0.3);
  });
});

describe("kronorTillOre och radBelopp", () => {
  it("gör om kronor till hela ören", () => {
    expect(kronorTillOre(1234.5)).toBe(123450);
    expect(kronorTillOre(0.1 + 0.2)).toBe(30);
    expect(kronorTillOre(-670.31)).toBe(-67031);
  });

  it("räknar radbelopp utan flyttalsbrus", () => {
    // 49,90 × 3 = 149,70000000000002 i flyttal
    expect(radBelopp(49.9, 3)).toBe(149.7);
    expect(radBelopp(12.5, 2.5)).toBe(31.25);
    expect(radBelopp(650, 2.75)).toBe(1787.5);
  });
});

describe("beräknaSummering", () => {
  it("summerar artiklar, övriga kostnader, arbetstid och resor", () => {
    const s = beräknaSummering(
      jobb({
        timpris: 650,
        milersattning: 2.5,
        artiklar: [artikel(49.9, 3, 30), artikel(12.5, 2.5)],
        ovrigaKostnader: [{ beskrivning: "Container", pris: 150 }],
        arbetstider: [arbete(2), arbete(0.75)],
        resor: [resa(12), resa(8)],
      }),
    );

    expect(s.artiklarSum).toBe(180.95); // 149,70 + 31,25
    expect(s.artiklarInkopSum).toBe(90); // 30 × 3 + 0 × 2,5
    expect(s.artiklarMarginal).toBe(90.95);
    expect(s.ovrigaSum).toBe(150);
    expect(s.totalTimmar).toBe(2.75);
    expect(s.arbetstidSum).toBe(1787.5); // 650 × 2,75
    expect(s.totalStracka).toBe(20);
    expect(s.antalResor).toBe(2);
    expect(s.resorSum).toBe(50); // 2,50 × 20
    expect(s.totalExklMoms).toBe(2168.45); // 180,95 + 150 + 1 787,50 + 50
  });

  it("ger noll för ett tomt jobb", () => {
    expect(beräknaSummering(jobb({})).totalExklMoms).toBe(0);
  });
});

describe("beräknaFaktura – löpande räkning", () => {
  it("räknar moms, ROT och öresutjämning (exemplet från #13)", () => {
    // 2,75 h × 650 kr + 3 × 49,90 kr med ROT
    const f = beräknaFaktura(
      jobbPrisunderlag(
        jobb({
          timpris: 650,
          rotAvdrag: true,
          artiklar: [artikel(49.9, 3)],
          arbetstider: [arbete(2.75)],
        }),
      ),
    );

    expect(f.exklMoms).toBe(1937.2); // 1 787,50 + 149,70
    expect(f.moms).toBe(484.3); // 25 % av 1 937,20
    expect(f.totalInklMoms).toBe(2421.5);
    expect(f.arbetskostnad).toBe(1787.5);
    expect(f.rotUnderlag).toBe(2234.38); // 1 787,50 × 1,25 = 2 234,375
    expect(f.rotAvdrag).toBe(670.31); // 30 % av 2 234,38 = 670,314
    expect(f.oresutjamning).toBe(-0.19); // 2 421,50 − 670,31 = 1 751,19
    expect(f.attBetala).toBe(1751);
    gårJämntUpp(f);
  });

  it("avrundar att betala uppåt med positiv öresutjämning", () => {
    const f = beräknaFaktura(
      jobbPrisunderlag(jobb({ artiklar: [artikel(99.9, 1)] })),
    );

    expect(f.exklMoms).toBe(99.9);
    expect(f.moms).toBe(24.98); // 24,975 → 24,98
    expect(f.totalInklMoms).toBe(124.88);
    expect(f.rotAvdrag).toBe(0);
    expect(f.oresutjamning).toBe(0.12);
    expect(f.attBetala).toBe(125);
    gårJämntUpp(f);
  });

  it("räknar ROT bara på arbetet, inte på material", () => {
    const f = beräknaFaktura(
      jobbPrisunderlag(
        jobb({
          timpris: 500,
          rotAvdrag: true,
          artiklar: [artikel(1000, 1)],
          arbetstider: [arbete(2)],
        }),
      ),
    );

    expect(f.exklMoms).toBe(2000);
    expect(f.moms).toBe(500);
    expect(f.arbetskostnad).toBe(1000);
    expect(f.rotUnderlag).toBe(1250); // 1 000 × 1,25
    expect(f.rotAvdrag).toBe(375); // 30 % av 1 250
    expect(f.attBetala).toBe(2125); // 2 500 − 375
    gårJämntUpp(f);
  });

  it("ställer upp raderna i ordning: artiklar, kostnader, arbete, resor", () => {
    const f = beräknaFaktura(
      jobbPrisunderlag(
        jobb({
          timpris: 650,
          milersattning: 2.5,
          artiklar: [{ ...artikel(12.5, 2.5), enhet: " M " }],
          ovrigaKostnader: [{ beskrivning: "Container", pris: 150 }],
          arbetstider: [arbete(2.75)],
          resor: [resa(20)],
        }),
      ),
    );

    expect(f.rader.map((r) => [r.typ, r.antal, r.enhet, r.belopp])).toEqual([
      ["artikel", 2.5, "m", 31.25],
      ["kostnad", 1, "st", 150],
      ["arbete", 2.75, "h", 1787.5],
      ["resa", 20, "km", 50],
    ]);
    expect(f.exklMoms).toBe(2018.75);
    gårJämntUpp(f);
  });

  it("tar inte med arbetstid utan timpris som rad", () => {
    const f = beräknaFaktura(
      jobbPrisunderlag(
        jobb({ artiklar: [artikel(100, 1)], arbetstider: [arbete(3)] }),
      ),
    );

    expect(f.rader.map((r) => r.typ)).toEqual(["artikel"]);
    expect(f.exklMoms).toBe(100);
  });
});

describe("beräknaFaktura – fast pris", () => {
  it("ersätter raderna och räknar ROT på den angivna arbetsdelen", () => {
    const f = beräknaFaktura(
      jobbPrisunderlag(
        jobb({
          fastPris: 10000,
          fastPrisArbete: 6000,
          rotAvdrag: true,
          // Loggad tid och material står inte på fakturan vid fast pris
          timpris: 650,
          arbetstider: [arbete(5)],
          artiklar: [artikel(500, 2)],
        }),
      ),
    );

    expect(f.rader).toEqual([]);
    expect(f.exklMoms).toBe(10000);
    expect(f.moms).toBe(2500);
    expect(f.arbetskostnad).toBe(6000);
    expect(f.rotUnderlag).toBe(7500); // 6 000 × 1,25
    expect(f.rotAvdrag).toBe(2250); // 30 % av 7 500
    expect(f.oresutjamning).toBe(0);
    expect(f.attBetala).toBe(10250); // 12 500 − 2 250
    gårJämntUpp(f);
  });

  it("avrundar fast pris med ören", () => {
    const f = beräknaFaktura(jobbPrisunderlag(jobb({ fastPris: 4999.99 })));

    expect(f.moms).toBe(1250); // 1 249,9975 → 1 250,00
    expect(f.totalInklMoms).toBe(6249.99);
    expect(f.oresutjamning).toBe(0.01);
    expect(f.attBetala).toBe(6250);
    gårJämntUpp(f);
  });

  it("kräver arbetsdelen när ROT väljs med fast pris", () => {
    const r = jobSchema.safeParse({ fastPris: 10000, rotAvdrag: true });
    expect(r.success).toBe(false);
  });

  it("tillåter inte en arbetsdel som är större än det fasta priset", () => {
    const r = jobSchema.safeParse({ fastPris: 1000, fastPrisArbete: 1500 });
    expect(r.success).toBe(false);
  });
});

describe("beräknaFaktura – omvänd byggmoms", () => {
  const underlag = {
    timpris: 600,
    rotAvdrag: true,
    arbetstider: [arbete(10)],
  };

  it("ger ingen moms och inget ROT för en företagskund med omvänd byggmoms", () => {
    const f = beräknaFaktura(
      jobbPrisunderlag({
        ...jobb(underlag),
        customer: { typ: "foretag", omvandByggmoms: true },
      }),
    );

    expect(f.omvandMoms).toBe(true);
    expect(f.exklMoms).toBe(6000);
    expect(f.moms).toBe(0);
    expect(f.rotAvdrag).toBe(0);
    expect(f.attBetala).toBe(6000);
    gårJämntUpp(f);
  });

  it("gäller aldrig en privatperson, även om flaggan ligger kvar", () => {
    const f = beräknaFaktura(
      jobbPrisunderlag({
        ...jobb(underlag),
        customer: { typ: "privat", omvandByggmoms: true },
      }),
    );

    expect(f.omvandMoms).toBe(false);
    expect(f.moms).toBe(1500);
    expect(f.rotAvdrag).toBe(2250); // 30 % av 6 000 × 1,25
    expect(f.attBetala).toBe(5250); // 7 500 − 2 250
  });
});

describe("offertPrisunderlag", () => {
  const offert = (data: Partial<z.input<typeof offertSchema>>) =>
    offertSchema.parse({
      customerId: "kund-1",
      offertdatum: "2026-11-30",
      giltigTill: "2026-12-30",
      ...data,
    });

  it("gör beräknad tid och körsträcka till varsin rad, som på en faktura", () => {
    const f = beräknaFaktura(
      offertPrisunderlag(
        offert({
          timpris: 650,
          milersattning: 2.5,
          beraknadeTimmar: 4,
          beraknadStracka: 30,
          artiklar: [artikel(49.9, 3)],
        }),
      ),
    );

    expect(f.rader.map((r) => [r.typ, r.belopp])).toEqual([
      ["artikel", 149.7],
      ["arbete", 2600], // 650 × 4
      ["resa", 75], // 2,50 × 30
    ]);
    expect(f.exklMoms).toBe(2824.7);
    expect(f.moms).toBe(706.18); // 706,175 → 706,18
    expect(f.attBetala).toBe(3531); // 3 530,88
    gårJämntUpp(f);
  });

  it("räknar samma belopp som ett jobb med samma underlag", () => {
    const frånOffert = beräknaFaktura(
      offertPrisunderlag(
        offert({ timpris: 650, beraknadeTimmar: 2.75, rotAvdrag: true }),
      ),
    );
    const frånJobb = beräknaFaktura(
      jobbPrisunderlag(
        jobb({ timpris: 650, arbetstider: [arbete(2.75)], rotAvdrag: true }),
      ),
    );

    expect(frånOffert.attBetala).toBe(frånJobb.attBetala);
    expect(frånOffert.rotAvdrag).toBe(frånJobb.rotAvdrag);
  });

  it("lägger inte till rader för noll timmar eller noll km", () => {
    const u = offertPrisunderlag(offert({ timpris: 650, milersattning: 2.5 }));
    expect(u.arbetstider).toEqual([]);
    expect(u.resor).toEqual([]);
  });
});

describe("personnummer och organisationsnummer", () => {
  it("godtar giltiga personnummer i olika format", () => {
    expect(arGiltigtPersonnummer("811218-9876")).toBe(true);
    expect(arGiltigtPersonnummer("19811218-9876")).toBe(true);
    expect(arGiltigtPersonnummer("8112189876")).toBe(true);
  });

  it("stoppar fel kontrollsiffra och omöjliga datum", () => {
    expect(arGiltigtPersonnummer("811218-9875")).toBe(false);
    expect(arGiltigtPersonnummer("811318-9876")).toBe(false); // månad 13
    expect(arGiltigtPersonnummer("abc")).toBe(false);
  });

  it("kontrollerar organisationsnummer med Luhn", () => {
    expect(arGiltigtOrgNummer("556036-0793")).toBe(true);
    expect(arGiltigtOrgNummer("556036-0794")).toBe(false);
  });
});
