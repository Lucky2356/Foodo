import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { seedArticles } from '../data/seed';
import { readingMinutes } from '../lib/format';
import { matchesSearch, searchTokens } from '../lib/recipes';
import { Icon } from '../ui/icons';
import { Chip, Empty, PageHead } from '../ui/kit';

export default function ArticlesPage() {
  const { articleId } = useParams();
  const [topic, setTopic] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const tokens = useMemo(() => searchTokens(query), [query]);
  const topics = useMemo(() => [...new Set(seedArticles.map((a) => a.category_name))], []);
  const articleIndex = articleId ? seedArticles.findIndex((a) => a.id === articleId) : -1;
  const article = articleIndex >= 0 ? seedArticles[articleIndex] : null;
  if (articleId && !article) return <Empty page icon="leaf" title="Статья не найдена" action={<Link className="btn" to="/articles">Все статьи</Link>} />;
  if (article) {
    const prevArticle = seedArticles[(articleIndex - 1 + seedArticles.length) % seedArticles.length];
    const nextArticle = seedArticles[(articleIndex + 1) % seedArticles.length];
    const showPrev = prevArticle && prevArticle.id !== article.id && prevArticle.id !== nextArticle?.id;
    const showNext = nextArticle && nextArticle.id !== article.id;
    return (
      <article className="stack narrow article fade-in" style={{ ['--gap' as string]: '16px' }}>
        <Link to="/articles" className="btn ghost small" style={{ alignSelf: 'flex-start' }}>
          <Icon name="back" size={16} /> Все статьи
        </Link>
        <div className="row wrap" style={{ ['--gap' as string]: '8px' }}>
          <span className="badge green">{article.category_name}</span>
          <span className="badge">~{readingMinutes(article.body)} мин чтения</span>
        </div>
        <h1>{article.title}</h1>
        <div className="prose">
          {article.body.split('\n\n').map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        {(showPrev || showNext) && (
          <div className="stack" style={{ ['--gap' as string]: '10px', marginTop: 8 }}>
            {showPrev && (
              <Link to={`/articles/${prevArticle.id}`} className="card card-link row">
                <Icon name="back" size={18} />
                <div className="grow">
                  <span className="muted tiny">Предыдущая статья · {prevArticle.category_name}</span>
                  <strong style={{ display: 'block' }}>{prevArticle.title}</strong>
                </div>
              </Link>
            )}
            {showNext && (
              <Link to={`/articles/${nextArticle.id}`} className="card card-link row">
                <div className="grow">
                  <span className="muted tiny">Следующая статья · {nextArticle.category_name}</span>
                  <strong style={{ display: 'block' }}>{nextArticle.title}</strong>
                </div>
                <Icon name="chevron" size={18} />
              </Link>
            )}
          </div>
        )}
      </article>
    );
  }
  const list = seedArticles.filter((a) => {
    if (topic && a.category_name !== topic) return false;
    if (tokens.length > 0 && !matchesSearch(`${a.title} ${a.summary} ${a.body}`, tokens)) return false;
    return true;
  });
  const isFiltered = topic !== null || tokens.length > 0;
  return (
    <div className="stack">
      <PageHead eyebrow="Журнал" title="Статьи" subtitle="Коротко о меню, КБЖУ, покупках и честных данных." />
      <search>
        <label className="search">
          <span className="visually-hidden">Поиск по статьям</span>
          <Icon name="search" size={18} />
          <input
            type="search"
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по темам и ключевым словам"
            aria-label="Поиск по статьям"
            autoComplete="off"
          />
          {query && (
            <button type="button" className="icon-btn small search-clear" onClick={() => setQuery('')} aria-label="Очистить поиск статей">
              <Icon name="close" size={16} />
            </button>
          )}
        </label>
      </search>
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
      {isFiltered && list.length > 0 && (
        <p className="muted small" style={{ margin: 0 }}>
          Найдено статей: {list.length}
        </p>
      )}
      {list.length === 0 ? (
        <Empty
          icon="search"
          title="Статей по запросу не найдено"
          action={
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setQuery('');
                setTopic(null);
              }}
            >
              Сбросить поиск
            </button>
          }
        />
      ) : (
        <div className="grid">
          {list.map((a) => (
            <Link key={a.id} to={`/articles/${a.id}`} className="card card-link stack" style={{ ['--gap' as string]: '8px' }}>
              <div className="row between wrap" style={{ ['--gap' as string]: '6px' }}>
                <span className="badge green">{a.category_name}</span>
                <span className="muted tiny">~{readingMinutes(a.body)} мин</span>
              </div>
              <h2 className="h3">{a.title}</h2>
              <p className="muted small">{a.summary}</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
