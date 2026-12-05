import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { seedArticles } from '../data/seed';
import { Icon } from '../ui/icons';
import { Chip, Empty, PageHead } from '../ui/kit';

export default function ArticlesPage() {
  const { articleId } = useParams();
  const [topic, setTopic] = useState<string | null>(null);
  const topics = useMemo(() => [...new Set(seedArticles.map((a) => a.category_name))], []);
  const articleIndex = articleId ? seedArticles.findIndex((a) => a.id === articleId) : -1;
  const article = articleIndex >= 0 ? seedArticles[articleIndex] : null;
  if (articleId && !article) return <Empty page icon="leaf" title="Статья не найдена" action={<Link className="btn" to="/articles">Все статьи</Link>} />;
  if (article) {
    const nextArticle = seedArticles[(articleIndex + 1) % seedArticles.length];
    return (
      <article className="stack narrow article fade-in" style={{ ['--gap' as string]: '16px' }}>
        <Link to="/articles" className="btn ghost small" style={{ alignSelf: 'flex-start' }}>
          <Icon name="back" size={16} /> Все статьи
        </Link>
        <span className="badge green" style={{ alignSelf: 'flex-start' }}>
          {article.category_name}
        </span>
        <h1>{article.title}</h1>
        <div className="prose">
          {article.body.split('\n\n').map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        {nextArticle && nextArticle.id !== article.id && (
          <Link to={`/articles/${nextArticle.id}`} className="card card-link row" style={{ marginTop: 8 }}>
            <div className="grow">
              <span className="muted tiny">Следующая статья · {nextArticle.category_name}</span>
              <strong style={{ display: 'block' }}>{nextArticle.title}</strong>
            </div>
            <Icon name="chevron" size={18} />
          </Link>
        )}
      </article>
    );
  }
  const list = topic ? seedArticles.filter((a) => a.category_name === topic) : seedArticles;
  return (
    <div className="stack">
      <PageHead eyebrow="Журнал" title="Статьи" subtitle="Коротко о меню, КБЖУ, покупках и честных данных." />
      {topics.length > 1 && (
        <div className="chips" role="group" aria-label="Рубрики">
          <Chip on={topic === null} onClick={() => setTopic(null)}>
            Все
          </Chip>
          {topics.map((t) => (
            <Chip key={t} on={topic === t} onClick={() => setTopic(topic === t ? null : t)}>
              {t}
            </Chip>
          ))}
        </div>
      )}
      <div className="grid">
        {list.map((a) => (
          <Link key={a.id} to={`/articles/${a.id}`} className="card card-link stack" style={{ ['--gap' as string]: '8px' }}>
            <span className="badge green" style={{ alignSelf: 'flex-start' }}>
              {a.category_name}
            </span>
            <h2 className="h3">{a.title}</h2>
            <p className="muted small">{a.summary}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
