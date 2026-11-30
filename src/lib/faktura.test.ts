import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  fakturaFel,
  skapaFakturaData,
  skapaKreditfaktura,
  type FakturaForetag,
} from "./faktura";
import {
  companySchema,
  customerSchema,
  jobSchema,
  type Customer,
  type Job,
} from "./job-schema";

// Förväntade belopp är kontrollräknade för hand.

const foretag: FakturaForetag = companySchema.parse({
  name: "Skeninge VVS AB",
  orgNummer: "556036-0793",
  momsNummer: "SE556036079301",
  fSkatt: true,
  forfallodagar: 30,
});

function kund(data: Partial<z.input<typeof customerSchema>> = {}): Customer {
  return {
    ...customerSchema.parse({
      namn: "Anna Andersson",
      personnummer: "811218-9876",
      fastighetsbeteckning: "Berga 1:23",
      ...data,
    }),
    id: "kund-1",
    companyId: "foretag-1",
    skapad: "2026-11-01T10:00:00.000Z",
  };
}

function jobb(
  data: z.input<typeof jobSchema>,
  customer: Customer | null = kund(),
): Job {
  return {
    ...jobSchema.parse(data),
    id: "jobb-1",
    skapad: "2026-11-01T10:00:00.000Z",
    customer,
  };
}

// 2,75 h × 650 kr + 3 × 49,90 kr med ROT – samma som i job-schema.test.ts
const rotJobb = () =>
  jobb({
    timpris: 650,
    rotAvdrag: true,
    artiklar: [{ namn: "Kopplingar", pris: 49.9, antal: 3 }],
    arbetstider: [
      { datum: "2026-11-14", timmar: 2 },
      { datum: "2026-11-03", timmar: 0.75 },
    ],
    resor: [{ datum: "2026-11-10", stracka: 12 }],
  });

describe("skapaFakturaData", () => {
  it("tar med summorna från beräknaFaktura och räknar förfallodatum", () => {
    const f = skapaFakturaData(rotJobb(), foretag, {
      fakturanummer: 1001,
      fakturadatum: "2026-11-30",
    });

    expect(f.fakturanummer).toBe(1001);
    expect(f.forfallodatum).toBe("2026-12-30"); // 30 dagar
    expect(f.summa).toEqual({
      exklMoms: 1937.2,
      arbetskostnad: 1787.5,
      moms: 484.3,
      rotUnderlag: 2234.38,
      rotAvdrag: 670.31,
      oresutjamning: -0.19,
      attBetala: 1751,
    });
    expect(f.satser).toEqual({ momsProcent: 25, rotProcent: 30 });
  });

  it("anger första och sista datum bland arbetspass och resor", () => {
    const f = skapaFakturaData(rotJobb(), foretag, {
      fakturanummer: null,
      fakturadatum: "2026-11-30",
    });
    expect(f.utfortPeriod).toEqual({ fran: "2026-11-03", till: "2026-11-14" });
  });

  it("tar bara med personnumret när ROT gäller", () => {
    const medRot = skapaFakturaData(rotJobb(), foretag, {
      fakturanummer: null,
      fakturadatum: "2026-11-30",
    });
    expect(medRot.rotAvdrag).toBe(true);
    expect(medRot.kund?.personnummer).toBe("811218-9876");

    const utanRot = skapaFakturaData(
      { ...rotJobb(), rotAvdrag: false },
      foretag,
      { fakturanummer: null, fakturadatum: "2026-11-30" },
    );
    expect(utanRot.rotAvdrag).toBe(false);
    expect(utanRot.kund?.personnummer).toBe("");
  });
});

describe("fakturaFel", () => {
  it("godkänner ett komplett jobb", () => {
    expect(fakturaFel(rotJobb(), foretag)).toEqual([]);
  });

  it("stoppar en faktura utan kund och utan belopp", () => {
    const fel = fakturaFel(jobb({}, null), foretag);
    expect(fel).toHaveLength(2);
    expect(fel[0]).toMatch(/kund/);
    expect(fel[1]).toMatch(/0 kr/);
  });

  it("kräver säljarens momsregistreringsnummer i rätt format", () => {
    expect(fakturaFel(rotJobb(), { ...foretag, momsNummer: "" })).toEqual([
      expect.stringMatching(/momsregistreringsnummer/),
    ]);
    expect(fakturaFel(rotJobb(), { ...foretag, momsNummer: "SE123" })).toEqual([
      expect.stringMatching(/fel format/),
    ]);
  });

  it("kräver en beskrivning av arbetet vid fast pris", () => {
    const fel = fakturaFel(jobb({ fastPris: 5000 }), foretag);
    expect(fel).toEqual([expect.stringMatching(/Utfört arbete/)]);
  });

  it("kräver personnummer och bostad för ROT", () => {
    const utanUppgifter = kund({ personnummer: "", fastighetsbeteckning: "" });
    const fel = fakturaFel({ ...rotJobb(), customer: utanUppgifter }, foretag);
    expect(fel).toEqual([
      expect.stringMatching(/personnummer och fastighetsbeteckning/),
    ]);
  });

  it("godtar bostadsrätt med föreningens org.nr och lägenhetsnummer", () => {
    const brf = kund({
      fastighetsbeteckning: "",
      brfOrgNummer: "556036-0793",
      lagenhetsnummer: "1101",
    });
    expect(fakturaFel({ ...rotJobb(), customer: brf }, foretag)).toEqual([]);
  });

  it("kräver kundens momsreg.nr vid omvänd byggmoms", () => {
    // Schemat stoppar redan detta – men en gammal kund kan sakna numret
    const byggfirma: Customer = {
      ...kund({ typ: "foretag", foretagsnamn: "Bygg AB" }),
      omvandByggmoms: true,
      momsNummer: "",
    };
    const fel = fakturaFel(
      { ...rotJobb(), rotAvdrag: false, customer: byggfirma },
      foretag,
    );
    expect(fel).toEqual([expect.stringMatching(/Omvänd byggmoms/)]);
  });
});

describe("skapaKreditfaktura", () => {
  const original = () =>
    skapaFakturaData(rotJobb(), foretag, {
      fakturanummer: 1001,
      fakturadatum: "2026-11-30",
    });

  it("vänder tecken på alla belopp och tar ut originalet exakt", () => {
    const o = original();
    const k = skapaKreditfaktura(o, {
      fakturanummer: 1002,
      fakturadatum: "2026-12-05",
    });

    expect(k.summa).toEqual({
      exklMoms: -1937.2,
      arbetskostnad: -1787.5,
      moms: -484.3,
      rotUnderlag: -2234.38,
      rotAvdrag: -670.31,
      oresutjamning: 0.19,
      attBetala: -1751,
    });
    for (const [nyckel, belopp] of Object.entries(o.summa)) {
      const kredit = k.summa[nyckel as keyof typeof k.summa];
      expect(belopp + kredit).toBe(0);
    }
    expect(k.rader.map((r) => [r.antal, r.belopp])).toEqual([
      [-3, -149.7],
      [-2.75, -1787.5],
    ]);
  });

  it("hänvisar till originalet och förfaller samma dag", () => {
    const k = skapaKreditfaktura(original(), {
      fakturanummer: 1002,
      fakturadatum: "2026-12-05",
    });

    expect(k.fakturanummer).toBe(1002);
    expect(k.forfallodatum).toBe("2026-12-05");
    expect(k.krediterar).toEqual({
      fakturanummer: 1001,
      fakturadatum: "2026-11-30",
    });
  });

  it("ger 0 och inte −0 för belopp som är noll", () => {
    const utanRot = skapaFakturaData(
      { ...rotJobb(), rotAvdrag: false },
      foretag,
      { fakturanummer: 1001, fakturadatum: "2026-11-30" },
    );
    const k = skapaKreditfaktura(utanRot, {
      fakturanummer: 1002,
      fakturadatum: "2026-12-05",
    });
    expect(Object.is(k.summa.rotAvdrag, 0)).toBe(true);
  });

  it("vägrar kreditera en förhandsgranskning utan nummer", () => {
    const forhand = skapaFakturaData(rotJobb(), foretag, {
      fakturanummer: null,
      fakturadatum: "2026-11-30",
    });
    expect(() =>
      skapaKreditfaktura(forhand, {
        fakturanummer: 1002,
        fakturadatum: "2026-12-05",
      }),
    ).toThrow();
  });
});
