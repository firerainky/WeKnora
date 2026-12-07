package session

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCustomerSolutionRequiresExactAndCorrectlyTypedQuotes(t *testing.T) {
	sources := map[int]briefSource{
		1: {Kind: "lead", Excerpt: "客户希望改善 InP 刻蚀均匀性。"},
		2: {Kind: "capability", Excerpt: "NE-550 EX 支持 InP 刻蚀。样片测试均匀性 1.5%。"},
		3: {Kind: "capability", Excerpt: "Other Etcher：样片测试均匀性 1.0%。"},
	}
	newDraft := func(requirement, candidate, comparison string) string {
		return `{"requirements":[` + requirement + `],"candidates":[{` + candidate +
			`,"comparisons":[` + comparison + `]}],"next_action":"确认目标和测量方法"}`
	}
	requirement := `{"label":"均匀性","source_id":1,"quote":"客户希望改善 InP 刻蚀均匀性。"}`
	candidate := `"model":"NE-550 EX","source_id":2,"quote":"NE-550 EX 支持 InP 刻蚀。"`
	comparison := `{"requirement":1,"source_id":2,"quote":"样片测试均匀性 1.5%。","assessment":"客户目标值与测量口径待确认。"}`
	draft, err := parseCustomerSolution(newDraft(requirement, candidate, comparison), sources)
	require.NoError(t, err)
	require.Equal(t, "客户希望改善 InP 刻蚀均匀性。", draft.Requirements[0].Quote)
	require.Equal(t, "样片测试均匀性 1.5%。", draft.Candidates[0].Comparisons[0].Quote)

	_, err = parseCustomerSolution(newDraft(
		`{"label":"均匀性","source_id":1,"quote":"客户要求均匀性 ≤2%。"}`, candidate, comparison,
	), sources)
	require.ErrorContains(t, err, "invalid customer requirement")

	_, err = parseCustomerSolution(newDraft(
		`{"label":"均匀性","source_id":2,"quote":"样片测试均匀性 1.5%。"}`, candidate, comparison,
	), sources)
	require.ErrorContains(t, err, "invalid customer requirement")

	_, err = parseCustomerSolution(newDraft(requirement, candidate,
		`{"requirement":1,"source_id":3,"quote":"样片测试均匀性 1.0%。","assessment":"条件未核对。"}`,
	), sources)
	require.ErrorContains(t, err, "invalid equipment comparison")
}

func TestCustomerSolutionSupportsClarificationWithoutEquipment(t *testing.T) {
	draft, err := parseCustomerSolution(`{
		"requirements": [],
		"candidates": [],
		"steps": ["与客户确认工艺方向"],
		"questions": ["需要处理哪类材料？"],
		"next_action": "联系原记录对应客户，确认材料和应用。"
	}`, map[int]briefSource{1: {Kind: "report", Excerpt: "客户希望安排技术交流。"}})
	require.NoError(t, err)
	require.Empty(t, draft.Candidates)
	require.NotEmpty(t, draft.Questions)
}
