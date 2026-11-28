import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import type { Message } from '@/types/ai';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { chatAmounts } from '@/components/ai/chat-amounts';

const ValuationsContext = React.createContext<Message['valuations']>(undefined);
const markdownPlugins = [chatAmounts];
const markdownComponents: Components = {
  span: function AmountSpan({ node, children }) {
    const valuations = React.useContext(ValuationsContext);
    const props = node?.properties;
    if (typeof props?.dataChatAmount !== 'string' || typeof props.dataChatCurrency !== 'string') {
      return <span>{children}</span>;
    }
    const valuation = valuations?.find(
      value => value.currency === props.dataChatCurrency && value.amount === props.dataChatAmount
    );
    return (
      <span data-chat-start={props.dataChatStart} data-chat-end={props.dataChatEnd}>
        <CurrencyAmount
          amount={props.dataChatAmount}
          currency={props.dataChatCurrency}
          recordedAmounts={
            valuation && [{ currency: valuation.baseCurrency, amount: valuation.baseAmount }]
          }
          conversionDate={typeof props.dataChatDate === 'string' ? props.dataChatDate : undefined}
          inline
        />
      </span>
    );
  },
  // Style code blocks
  code: ({ node: _node, className, children, ...props }) => {
    const inline = !className;
    return inline ? (
      <code className="bg-surface-elevated rounded px-1.5 py-0.5 text-sm font-mono" {...props}>
        {children}
      </code>
    ) : (
      <code
        className="block bg-background text-text-secondary rounded-lg p-4 overflow-x-auto text-sm font-mono"
        {...props}
      >
        {children}
      </code>
    );
  },
  // Render image descriptions without initiating third-party requests from a private chat.
  img: ({ alt }) => <>{alt}</>,
  // Style links
  a: ({ node: _node, children, ...props }) => (
    <a
      className="text-blue-600 hover:underline"
      target="_blank"
      rel="noopener noreferrer"
      {...props}
    >
      {children}
    </a>
  ),
  // Style lists
  ul: ({ node: _node, children, ...props }) => (
    <ul className="list-disc pl-5 space-y-1" {...props}>
      {children}
    </ul>
  ),
  ol: ({ node: _node, children, ...props }) => (
    <ol className="list-decimal pl-5 space-y-1" {...props}>
      {children}
    </ol>
  ),
  // Style headings
  h1: ({ node: _node, children, ...props }) => (
    <h1 className="text-2xl font-bold mt-4 mb-2" {...props}>
      {children}
    </h1>
  ),
  h2: ({ node: _node, children, ...props }) => (
    <h2 className="text-xl font-bold mt-3 mb-2" {...props}>
      {children}
    </h2>
  ),
  h3: ({ node: _node, children, ...props }) => (
    <h3 className="text-lg font-semibold mt-2 mb-1" {...props}>
      {children}
    </h3>
  ),
  // Style paragraphs
  p: ({ node: _node, children, ...props }) => (
    <p className="mb-2 last:mb-0" {...props}>
      {children}
    </p>
  ),
};

export const ChatMarkdown = React.memo(function ChatMarkdown({
  content,
  valuations,
}: Pick<Message, 'content' | 'valuations'>) {
  return (
    <ValuationsContext.Provider value={valuations}>
      <ReactMarkdown rehypePlugins={markdownPlugins} components={markdownComponents}>
        {content}
      </ReactMarkdown>
    </ValuationsContext.Provider>
  );
});
