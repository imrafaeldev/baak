// Conferência léxica do texto da IA contra o recorte enviado a ela. Aponta frases com termos ou identificadores que não
// aparecem em nenhuma fonte do pedido. É um alerta de leitura: casar palavras não prova a afirmação, e a falta delas não
// a desmente.

export interface Unsupported {
  sentence: string;
  terms: string[];
}

const COMMON = new Set(
  (
    "ainda alem algum alguma alguns algumas antes apenas aquela aquele assim cada casos coisa como contra depois desde dessa desse desta deste dentro disso durante embora enquanto entre entao essa esse essas esses esta este estas estes estao exemplo feita feito forma havia isso isto maior mais mesma mesmo menos muito muita nessa nesse nesta neste nada onde outra outro outras outros para parte pela pelo pelas pelos pode podem porque portanto porem possui precisa primeiro quais qual qualquer quando quanto quem sejam sempre sendo sobre tambem tanto tem toda todas todo todos trata uma umas usar usada usado utiliza vez vezes " +
    "about above after again also although always another around because been before being below between both could does doing during each either every from further have having here into itself just like make many more most much must need needs only other over same should since some such than that their them then there these they this those through under until upon used uses using very well were what when where which while will with within without would your"
  ).split(" "),
);

const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Radical curto: basta para casar "agenda", "agendas" e "agendamento" sem dicionário. */
const stem = (w: string) => (w.length > 5 ? w.slice(0, 5) : w);
const words = (s: string) => plain(s).match(/[\p{L}\p{N}]+/gu) ?? [];
/** Nome técnico: código, caminho, número ou caixa mista. Um desses inventado engana mais do que um sinônimo. */
const technical = (raw: string) => /\d|[/_]|\p{Ll}\p{Lu}|\p{Lu}{3,}/u.test(raw);

export function unsupported(text: string, evidence: (string | null | undefined)[]): Unsupported[] {
  const corpus = evidence.filter(Boolean).join("\n");
  const known = new Set(words(corpus).map(stem));
  const has = (w: string) => known.has(stem(w));
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[\s#>*-]+/, "").trim())
    .filter(Boolean)
    .flatMap((sentence) => {
      const names = (sentence.match(/[\p{L}\p{N}][\p{L}\p{N}/_.-]*/gu) ?? [])
        .map((n) => n.replace(/[.\-/]+$/, ""))
        .filter((n) => technical(n) && !words(n).every(has));
      const content = [...new Set(words(sentence))].filter((w) => w.length > 3 && !COMMON.has(w) && !/\d/.test(w));
      const missing = content.filter((w) => !has(w));
      if (!names.length && (missing.length < 3 || missing.length * 2 < content.length)) return [];
      return [{ sentence, terms: [...new Set(names.length ? names : missing)].slice(0, 6) }];
    });
}
