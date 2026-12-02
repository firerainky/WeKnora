package session

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCustomerBriefCitations(t *testing.T) {
	result, err := parseCustomerBrief("```json\n"+`{
		"demand": {"text":"展会提到干泵","source_ids":[1,1,3,99]},
		"follow_up": {"text":"已完成拜访","source_ids":[1]},
		"technical": {"text":"设备资料提到干泵应用条件","source_ids":[3,2]},
		"next_step": {"text":"建议先核实客户工艺条件","source_ids":[99]}
	}`+"\n```", map[int]string{1: "lead", 2: "report", 3: "capability"})

	require.NoError(t, err)
	require.Equal(t, []int{1}, result.Demand.SourceIDs)
	require.Empty(t, result.FollowUp.Text)
	require.Empty(t, result.FollowUp.SourceIDs)
	require.Equal(t, []int{3}, result.Technical.SourceIDs)
	require.NotEmpty(t, result.NextStep.Text)
	require.Empty(t, result.NextStep.SourceIDs)
}

func TestCustomerBriefRejectsUncitedSummary(t *testing.T) {
	_, err := parseCustomerBrief(`{"demand":{"text":"已明确需求","source_ids":[42]}}`, map[int]string{1: "lead"})
	require.ErrorContains(t, err, "no cited claims")
}
