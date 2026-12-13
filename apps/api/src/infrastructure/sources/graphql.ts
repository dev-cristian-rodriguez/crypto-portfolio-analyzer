import { z } from 'zod';
import { HttpError, type HttpClient } from '../http/http-client';

const errorsSchema = z
  .object({ errors: z.array(z.object({ message: z.string() }).loose()).optional() })
  .loose();

/** POSTs a GraphQL query; GraphQL errors (sent with HTTP 200) become HttpErrors. */
export async function graphql<S extends z.ZodType>(
  http: HttpClient,
  url: string,
  query: string,
  variables: Record<string, unknown>,
  schema: S,
): Promise<z.infer<S>> {
  const raw = await http.json(url, z.unknown(), { method: 'POST', body: { query, variables } });
  const errors = errorsSchema.safeParse(raw);
  if (errors.success && errors.data.errors?.length) {
    throw new HttpError(`GraphQL error: ${errors.data.errors[0]!.message}`, 200, url);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new HttpError(
      `Unexpected GraphQL response: ${first?.path.join('.') ?? ''} ${first?.message ?? ''}`.trim(),
      200,
      url,
    );
  }
  return parsed.data;
}
