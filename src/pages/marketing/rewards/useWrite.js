// A change to the program, done honestly: nothing is shown as done until the
// server has answered; what it said is kept as `problem` when it refused; the
// page then reads the program again from the server rather than trusting what
// it sent.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@/lib/toast';
import { RIGHTS, problemText } from '@/lib/storeRewardsModel';

export const rewardsKey = (bizId, ...rest) => ['store-rewards', bizId, ...rest];

/**
 * @param {object} o
 * @param {string} o.bizId
 * @param {(vars: any) => Promise<any>} o.run
 * @param {string} [o.done]        said after the server confirms
 * @param {string[]} [o.right]     the rights the server asks for
 * @param {string} o.fallback      said when the server gave no sentence
 * @param {(data: any, vars: any) => void} [o.onDone]
 */
export function useWrite({ bizId, run, done, right = RIGHTS.manage, fallback, onDone }) {
  const qc = useQueryClient();
  const [problem, setProblem] = useState(null);
  const mutation = useMutation({
    mutationFn: run,
    onMutate: () => setProblem(null),
    onSuccess: (data, vars) => {
      qc.invalidateQueries({ queryKey: rewardsKey(bizId) });
      if (done) toast.go(done);
      if (onDone) onDone(data, vars);
    },
    onError: (e) => setProblem(problemText(e, { right, fallback })),
  });
  return { mutate: mutation.mutate, isPending: mutation.isPending, problem, clear: () => setProblem(null) };
}
