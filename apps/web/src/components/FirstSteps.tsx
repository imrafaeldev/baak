// Projeto sem conhecimento: três começos concretos no Início e no Grafo — criar o primeiro nó, ligar um agente ou ver
// um exemplo pronto, que abre no mesmo formulário e só é salvo se a pessoa enviar.
import { requestEdit } from "../edit";
import { T, typeLabel } from "../i18n";
import { WriteOnly } from "../role";
import { adminHref } from "../router";
import { Icon } from "./Icon";
import { CopyButton } from "./ui";

const F = T.firstSteps;

export function FirstSteps({ level = 2 }: { level?: 2 | 3 }) {
  const Title = `h${level}` as const;
  const Sub = `h${level + 1}` as "h3" | "h4";
  const example = F.example;
  return (
    <section className="primeiros-passos" aria-labelledby="pp-t">
      <Title id="pp-t">{F.title}</Title>
      <p>{F.intro}</p>
      <ol>
        <li>
          <Sub>{F.createTitle}</Sub>
          <p>{F.createText}</p>
          <WriteOnly>
            <button type="button" className="primario" onClick={() => requestEdit({ entity: "nodes", action: "create" })}>
              <Icon name="mais" />
              {F.create}
            </button>
          </WriteOnly>
        </li>
        <li>
          <Sub>{F.agentTitle}</Sub>
          <p>{F.agentText}</p>
          {[F.agentPreview, F.agentInstall].map(([label, command]) => (
            <div key={command} className="pp-comando">
              <span>{label}</span>
              <code>{command}</code>
              <CopyButton text={command} label={F.copy} />
            </div>
          ))}
          <p className="muted">
            {F.agentAfter} <a href={adminHref}>{F.agentAdmin}</a>
          </p>
        </li>
        <li>
          <Sub>{F.exampleTitle}</Sub>
          <p>{F.exampleText}</p>
          <details>
            <summary>{F.exampleOpen}</summary>
            <dl className="pp-exemplo">
              <dt>{F.exampleType}</dt>
              <dd>{typeLabel(example.type)}</dd>
              <dt>{T.sync.fields.title}</dt>
              <dd>{example.title}</dd>
              <dt>{T.sync.fields.summary}</dt>
              <dd>{example.summary}</dd>
              <dt>{T.sync.fields.sources}</dt>
              <dd>{example.source}</dd>
            </dl>
            <WriteOnly>
              <button
                type="button"
                onClick={() =>
                  requestEdit({
                    entity: "nodes",
                    action: "create",
                    fields: {
                      type: example.type,
                      title: example.title,
                      summary: example.summary,
                      sources: JSON.stringify([{ kind: "conversation", reference: example.source }], null, 2),
                    },
                  })
                }
              >
                {F.exampleUse}
              </button>
            </WriteOnly>
          </details>
        </li>
      </ol>
    </section>
  );
}
